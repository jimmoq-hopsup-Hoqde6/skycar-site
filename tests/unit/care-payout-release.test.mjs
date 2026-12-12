import test from "node:test";
import assert from "node:assert/strict";
import { releasePayout } from "../../src/server/care/payout-release.mjs";
import { isDefinitiveStripeFailure } from "../../src/server/care/refund-flow.mjs";

const pending = { blocked: null, payout_id: "p1", status: "pending", amount_cents: 22000, stripe_account_id: "acct_1", stripe_payment_intent_id: "pi_1", stripe_transfer_id: null };
const timeout = Object.assign(new Error("timeout"), { name: "TimeoutError" });
const refused = Object.assign(new Error("Stripe request failed (400)"), { status: 400 });
function harness(row, { claim = "claimed", intent = { status: "succeeded", latest_charge: "ch_1" }, transfer = { id: "tr_1" } } = {}) {
  const calls = [];
  const deps = {
    prepare: async id => { calls.push(["prepare", id]); return row; },
    claim: async id => { calls.push(["claim", id]); return claim; },
    retrievePaymentIntent: async id => { calls.push(["intent", id]); if (intent instanceof Error) throw intent; return intent; },
    createTransfer: async input => { calls.push(["transfer", input]); if (transfer instanceof Error) throw transfer; return transfer; },
    recordAttempt: async (id, tr, definitive) => { calls.push(["record", id, tr, definitive]); return tr ? "transferred" : definitive ? "pending" : "sending"; },
    isDefinitiveFailure: isDefinitiveStripeFailure,
  };
  return { deps, calls, stripeCalls: () => calls.filter(([name]) => name === "intent" || name === "transfer") };
}

test("blocked payouts never reach Stripe, claim or record", async () => {
  for (const blocked of ["not_confirmed", "not_paid", "not_technician_completed", "no_technician_price", "payouts_not_ready"]) {
    const h = harness({ ...pending, blocked, payout_id: null, status: null });
    assert.equal(await releasePayout(h.deps, "j1"), blocked);
    assert.deepEqual(h.calls, [["prepare", "j1"]], blocked);
  }
});

test("nothing is sent unless the payout is claimed under the refund lock", async () => {
  const blocked = harness(pending, { claim: "blocked" });
  assert.equal(await releasePayout(blocked.deps, "j1"), "not_paid");
  assert.deepEqual(blocked.stripeCalls(), [], "a refund that started first stops the transfer");
  const done = harness(pending, { claim: "transferred" });
  assert.equal(await releasePayout(done.deps, "j1"), "transferred");
  assert.deepEqual(done.stripeCalls(), []);
});

test("an already transferred payout is returned without claiming or calling Stripe", async () => {
  const h = harness({ ...pending, status: "transferred", stripe_transfer_id: "tr_1" });
  assert.equal(await releasePayout(h.deps, "j1"), "transferred");
  assert.deepEqual(h.calls.map(c => c[0]), ["prepare"]);
});

test("an eligible payout is claimed, then transfers the payout amount from the customer's charge", async () => {
  const h = harness(pending);
  assert.equal(await releasePayout(h.deps, "j1"), "transferred");
  assert.deepEqual(h.calls.map(c => c[0]), ["prepare", "claim", "intent", "transfer", "record"]);
  assert.deepEqual(h.calls[3][1], { payoutId: "p1", journeyId: "j1", amountCents: 22000, destination: "acct_1", sourceCharge: "ch_1" });
  assert.deepEqual(h.calls[4], ["record", "p1", "tr_1", false]);
});

test("a payout left sending is retried with the same payout (and Stripe key)", async () => {
  const h = harness({ ...pending, status: "sending" });
  assert.equal(await releasePayout(h.deps, "j1"), "transferred");
  assert.equal(h.calls[3][1].payoutId, "p1");
});

test("unknown transfer outcomes stay sending; definitive refusals return to pending", async () => {
  const unknown = harness(pending, { transfer: timeout });
  assert.equal(await releasePayout(unknown.deps, "j1"), "sending");
  assert.deepEqual(unknown.calls.at(-1), ["record", "p1", null, false]);
  for (const status of [500, 503, 409, 429]) {
    assert.equal(await releasePayout(harness(pending, { transfer: Object.assign(new Error("x"), { status }) }).deps, "j1"), "sending", String(status));
  }
  const declined = harness(pending, { transfer: refused });
  assert.equal(await releasePayout(declined.deps, "j1"), "pending");
  assert.deepEqual(declined.calls.at(-1), ["record", "p1", null, true]);
});

test("an unsettled customer payment returns to pending without attempting a transfer", async () => {
  for (const intent of [{ status: "processing", latest_charge: "ch_1" }, { status: "succeeded", latest_charge: null }]) {
    const h = harness(pending, { intent });
    assert.equal(await releasePayout(h.deps, "j1"), "pending");
    assert.ok(!h.calls.some(c => c[0] === "transfer"));
  }
  const unreadable = harness(pending, { intent: timeout });
  assert.equal(await releasePayout(unreadable.deps, "j1"), "sending", "an unreadable intent is treated as unknown");
});

test("malformed prepare results are refused before claiming or Stripe", async () => {
  for (const row of [undefined, null, { ...pending, payout_id: null }, { ...pending, amount_cents: "22000" }, { ...pending, status: "other" }]) {
    const h = harness(row);
    await assert.rejects(releasePayout(h.deps, "j1"), /UNAVAILABLE/);
    assert.deepEqual(h.calls.map(c => c[0]), ["prepare"]);
  }
});
