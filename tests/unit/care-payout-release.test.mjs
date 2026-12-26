import test from "node:test";
import assert from "node:assert/strict";
import { releasePayout } from "../../src/server/care/payout-release.mjs";

const ready = { blocked: null, payout_id: "po-1", status: "pending", amount_cents: 22000, stripe_account_id: "acct_tech1", stripe_payment_intent_id: "pi_1" };
const timeout = Object.assign(new Error("timeout"), { status: undefined });
const refused = Object.assign(new Error("refused"), { status: 400 });
const forbidden = Object.assign(new Error("forbidden"), { status: 403 });

// A small in-memory model of the database claim rules (care_payout_claim / care_payout_record_attempt).
function store({ paymentHeld = true } = {}) {
  const db = { status: "pending", token: null, live: false, transfer: null, attempts: 0, held: paymentHeld };
  let n = 0;
  return {
    db,
    claim: async () => {
      if (db.status === "transferred") return { outcome: "transferred" };
      if (db.status === "sending" && db.token && db.live) return { outcome: "busy" };
      const reconcile = db.status === "sending";
      if (!reconcile && !db.held) return { outcome: "blocked" };
      db.status = "sending"; db.token = `t${++n}`; db.live = true; db.attempts++;
      return { outcome: "claimed", claim_token: db.token, reconcile, may_send: db.held };
    },
    recordAttempt: async (_id, token, transferId, outcome) => {
      if (db.status === "transferred") return "transferred";
      if (outcome === "transferred") { Object.assign(db, { status: "transferred", transfer: transferId, token: null, live: false }); return "transferred"; }
      if (db.token !== token) return db.status;
      if (outcome === "not_sent") { Object.assign(db, { status: "pending", token: null, live: false }); return "pending"; }
      Object.assign(db, { token: null, live: false }); return "sending";
    },
    expireLease: () => { db.live = false; },
  };
}

function deps(s, overrides = {}) {
  const calls = [];
  const stripe = { transfers: [] };
  return {
    calls, stripe,
    prepare: async () => ({ ...ready, status: s.db.status === "sending" ? "sending" : s.db.status }),
    funding: async () => ({ card_cents: 25300, refusals: 0 }),
    claim: s.claim,
    recordAttempt: s.recordAttempt,
    keepBack: async () => 0,
    findTransfer: async ({ payoutId }) => { calls.push("find"); return stripe.transfers.find(t => t.payoutId === payoutId) ?? null; },
    retrievePaymentIntent: async () => { calls.push("intent"); return { status: "succeeded", latest_charge: "ch_1" }; },
    createTransfer: async ({ payoutId }) => { calls.push("transfer"); const t = { id: "tr_1", payoutId }; stripe.transfers.push(t); return t; },
    isDefinitiveFailure: e => Number.isInteger(e?.status) && e.status >= 400 && e.status < 500 && e.status !== 409 && e.status !== 429,
    ...overrides,
  };
}

test("blocked, transferred and busy payouts send nothing", async () => {
  const s = store();
  for (const [row, expected] of [[{ blocked: "not_confirmed" }, "not_confirmed"], [{ ...ready, status: "transferred" }, "transferred"]]) {
    const d = deps(s, { prepare: async () => row });
    assert.equal(await releasePayout(d, "j1"), expected);
    assert.deepEqual(d.calls, []);
  }
  const blocked = store({ paymentHeld: false });
  assert.equal(await releasePayout(deps(blocked), "j1"), "not_paid");
  const busy = store(); busy.db.status = "sending"; busy.db.token = "other"; busy.db.live = true;
  const d = deps(busy);
  assert.equal(await releasePayout(d, "j1"), "sending", "another worker's live claim is left alone");
  assert.deepEqual(d.calls, []);
});

test("a fresh claim transfers once", async () => {
  const s = store(); const d = deps(s);
  assert.equal(await releasePayout(d, "j1"), "transferred");
  assert.deepEqual(d.calls, ["intent", "transfer"]);
  assert.equal(s.db.transfer, "tr_1");
});

test("before any transfer is attempted, failures return a fresh claim to pending", async () => {
  for (const intent of [async () => { throw forbidden; }, async () => ({ status: "succeeded", latest_charge: null }), async () => ({ status: "processing", latest_charge: "ch_1" })]) {
    const s = store(); const d = deps(s, { retrievePaymentIntent: intent });
    assert.equal(await releasePayout(d, "j1"), "pending");
    assert.equal(s.db.status, "pending");
  }
  const s = store(); const d = deps(s, { createTransfer: async () => { throw refused; } });
  assert.equal(await releasePayout(d, "j1"), "pending", "Stripe refused the transfer");
});

test("timeout, then a failed lookup on retry keeps refunds blocked (review of #197)", async () => {
  const s = store();
  const first = deps(s, { createTransfer: async ({ payoutId }) => { first.stripe.transfers.push({ id: "tr_late", payoutId }); throw timeout; } });
  assert.equal(await releasePayout(first, "j1"), "sending", "unknown outcome stays sending");
  const retry = deps(s, {
    findTransfer: async () => { throw forbidden; },
    retrievePaymentIntent: async () => { throw forbidden; },
  });
  assert.equal(await releasePayout(retry, "j1"), "sending", "a failed lookup cannot rule out the earlier send");
  assert.equal(s.db.status, "sending");
  // A later retry that can read Stripe records the transfer that was accepted; no second transfer.
  const resolved = deps(s); resolved.stripe.transfers.push(...first.stripe.transfers);
  assert.equal(await releasePayout(resolved, "j1"), "transferred");
  assert.equal(s.db.transfer, "tr_late");
  assert.ok(!resolved.calls.includes("transfer"));
});

test("timeout, then a missing charge on retry keeps refunds blocked while the transfer is unknown", async () => {
  const s = store();
  assert.equal(await releasePayout(deps(s, { createTransfer: async () => { throw timeout; } }), "j1"), "sending");
  const retry = deps(s, { findTransfer: async () => { throw timeout; }, retrievePaymentIntent: async () => ({ status: "succeeded", latest_charge: null }) });
  assert.equal(await releasePayout(retry, "j1"), "sending");
  assert.deepEqual(retry.calls, []);
});

test("a reconcile that finds no transfer sends with the same key, or releases only when certain", async () => {
  const s = store();
  assert.equal(await releasePayout(deps(s, { createTransfer: async () => { throw timeout; } }), "j1"), "sending");
  const retry = deps(s);
  assert.equal(await releasePayout(retry, "j1"), "transferred");
  assert.deepEqual(retry.calls, ["find", "intent", "transfer"]);
  // Payment no longer held (e.g. a dashboard refund) and Stripe lists no transfer: nothing sent, released.
  const t = store();
  assert.equal(await releasePayout(deps(t, { createTransfer: async () => { throw timeout; } }), "j1"), "sending");
  t.db.held = false;
  const check = deps(t);
  assert.equal(await releasePayout(check, "j1"), "pending");
  assert.deepEqual(check.calls, ["find"], "no new transfer once the payment is not held");
});

test("two overlapping claims: the second worker cannot clear the first worker's claim", async () => {
  const s = store();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = deps(s, { createTransfer: async ({ payoutId }) => { await gate; const t = { id: "tr_first", payoutId }; first.stripe.transfers.push(t); return t; } });
  const running = releasePayout(first, "j1");
  await new Promise(resolve => setImmediate(resolve));
  const second = deps(s, { retrievePaymentIntent: async () => { throw forbidden; } });
  assert.equal(await releasePayout(second, "j1"), "sending", "second worker sees a live claim");
  assert.equal(s.db.status, "sending", "refunds still blocked");
  // Even a stale worker holding an old token cannot release the payout.
  assert.equal(await s.recordAttempt("po-1", "t0", null, "not_sent"), "sending");
  release();
  assert.equal(await running, "transferred");
  assert.equal(s.db.transfer, "tr_first");
});

test("an expired lease is reconciled, not re-sent blindly", async () => {
  const s = store();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const stuck = deps(s, { createTransfer: async ({ payoutId }) => { stuck.stripe.transfers.push({ id: "tr_stuck", payoutId }); await gate; throw timeout; } });
  const running = releasePayout(stuck, "j1");
  await new Promise(resolve => setImmediate(resolve));
  s.expireLease();
  const next = deps(s); next.stripe.transfers.push(...stuck.stripe.transfers);
  assert.equal(await releasePayout(next, "j1"), "transferred");
  assert.deepEqual(next.calls, ["find"]);
  release();
  assert.equal(await running, "transferred", "the late worker changes nothing");
  assert.equal(s.db.transfer, "tr_stuck");
});

test("a payout larger than the card payment comes from Skycar's balance, with a new key after a certain refusal", async () => {
  const sent = [];
  for (const [funding, intent] of [[{ card_cents: 5000, refusals: 0 }, "pi_1"], [{ card_cents: 0, refusals: 2 }, null]]) {
    const s = store();
    const d = deps(s, { funding: async () => funding, prepare: async () => ({ ...ready, stripe_payment_intent_id: intent, status: s.db.status }),
      createTransfer: async input => { sent.push([input.sourceCharge, input.refusals]); return { id: "tr_balance" }; } });
    assert.equal(await releasePayout(d, "j1"), "transferred");
    assert.deepEqual(d.calls, [], "the card charge isn't read");
  }
  assert.deepEqual(sent, [[undefined, 0], [undefined, 2]]);
  const low = store();
  assert.equal(await releasePayout(deps(low, { funding: async () => ({ card_cents: 0, refusals: 0 }), createTransfer: async () => { throw refused; } }), "j1"), "pending", "a low balance is retried later");
  await assert.rejects(releasePayout(deps(store(), { prepare: async () => ({ ...ready, stripe_payment_intent_id: null }) }), "j1"));
  await assert.rejects(releasePayout(deps(store(), { funding: async () => undefined }), "j1"));
});
