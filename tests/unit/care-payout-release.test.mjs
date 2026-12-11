import test from "node:test";
import assert from "node:assert/strict";
import { releasePayout } from "../../src/server/care/payout-release.mjs";

const pending = { blocked: null, payout_id: "p1", status: "pending", amount_cents: 22000, stripe_account_id: "acct_1", stripe_payment_intent_id: "pi_1", stripe_transfer_id: null };
function harness(row, { intent = { status: "succeeded", latest_charge: "ch_1" }, transfer = { id: "tr_1" }, recorded } = {}) {
  const calls = [];
  const deps = {
    prepare: async id => { calls.push(["prepare", id]); return row; },
    retrievePaymentIntent: async id => { calls.push(["intent", id]); if (intent instanceof Error) throw intent; return intent; },
    createTransfer: async input => { calls.push(["transfer", input]); if (transfer instanceof Error) throw transfer; return transfer; },
    recordAttempt: async (id, tr) => { calls.push(["record", id, tr]); return recorded ?? (tr ? "transferred" : "pending"); },
  };
  return { deps, calls, stripeCalls: () => calls.filter(([name]) => name === "intent" || name === "transfer") };
}

test("blocked payouts never reach Stripe or record an attempt", async () => {
  for (const blocked of ["not_confirmed", "not_paid", "not_technician_completed", "no_technician_price", "payouts_not_ready"]) {
    const h = harness({ ...pending, blocked, payout_id: null, status: null });
    assert.equal(await releasePayout(h.deps, "j1"), blocked);
    assert.deepEqual(h.calls, [["prepare", "j1"]], blocked);
  }
});

test("an already transferred payout is returned without calling Stripe", async () => {
  const h = harness({ ...pending, status: "transferred", stripe_transfer_id: "tr_1" });
  assert.equal(await releasePayout(h.deps, "j1"), "transferred");
  assert.deepEqual(h.stripeCalls(), []);
});

test("an eligible payout transfers the payout amount from the customer's charge", async () => {
  const h = harness(pending);
  assert.equal(await releasePayout(h.deps, "j1"), "transferred");
  assert.deepEqual(h.calls.map(c => c[0]), ["prepare", "intent", "transfer", "record"]);
  assert.deepEqual(h.calls[2][1], { payoutId: "p1", journeyId: "j1", amountCents: 22000, destination: "acct_1", sourceCharge: "ch_1" });
  assert.deepEqual(h.calls[3], ["record", "p1", "tr_1"]);
});

test("Stripe failures or an unsettled payment leave the payout pending", async () => {
  for (const options of [{ intent: new Error("down") }, { transfer: new Error("declined") }, { intent: { status: "processing", latest_charge: "ch_1" } },
    { intent: { status: "succeeded", latest_charge: null } }, { transfer: { id: "bad" } }]) {
    const h = harness(pending, options);
    assert.equal(await releasePayout(h.deps, "j1"), "pending");
    assert.deepEqual(h.calls.at(-1), ["record", "p1", null]);
  }
});

test("malformed prepare results are refused before Stripe", async () => {
  for (const row of [undefined, null, { ...pending, payout_id: null }, { ...pending, amount_cents: "22000" }, { ...pending, status: "other" }]) {
    const h = harness(row);
    await assert.rejects(releasePayout(h.deps, "j1"), /UNAVAILABLE/);
    assert.deepEqual(h.stripeCalls(), []);
  }
});
