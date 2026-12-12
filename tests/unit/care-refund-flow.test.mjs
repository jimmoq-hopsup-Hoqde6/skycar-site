import test from "node:test";
import assert from "node:assert/strict";
import { runRefund, refundsForPaymentIntent, isDefinitiveStripeFailure } from "../../src/server/care/refund-flow.mjs";

const row = { payment_id: "pay1", stripe_payment_intent_id: "pi_1", amount_cents: 25300, stripe_refund_id: null, resumed: false };
const refund = (status, extra = {}) => ({ id: "re_1", status, amount: 25300, ...extra });
const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
const refused = Object.assign(new Error("Stripe request failed (400)"), { status: 400 });

function harness({ begin = row, create, retrieve, list = [] } = {}) {
  const calls = [];
  // Simulated database: only a full succeeded refund completes; failed/canceled/not_created restore held.
  const apply = async (paymentId, id, status, amount) => {
    calls.push(["apply", id, status, amount]);
    if (status === "succeeded" && id && amount === 25300) return "refunded";
    if ((status === "failed" || status === "canceled") && id) return "held";
    if (status === "not_created" && !id) return "held";
    return "refunding";
  };
  const deps = {
    begin: async () => begin,
    createRefund: async input => { calls.push(["create", input.paymentIntent]); if (create instanceof Error) throw create; return create; },
    retrieveRefund: async id => { calls.push(["retrieve", id]); if (retrieve instanceof Error) throw retrieve; return retrieve; },
    listRefunds: async pi => { calls.push(["list", pi]); if (list instanceof Error) throw list; return list; },
    apply, isDefinitiveFailure: isDefinitiveStripeFailure,
  };
  return { deps, calls };
}

test("only a succeeded full refund completes", async () => {
  const h = harness({ create: refund("succeeded") });
  assert.equal(await runRefund(h.deps), "refunded");
  assert.deepEqual(h.calls.at(-1), ["apply", "re_1", "succeeded", 25300]);
});

test("pending and requires_action stay refunding with the refund id recorded", async () => {
  for (const status of ["pending", "requires_action"]) {
    const h = harness({ create: refund(status) });
    assert.equal(await runRefund(h.deps), "refunding", status);
    assert.deepEqual(h.calls.at(-1), ["apply", "re_1", status, 25300]);
  }
});

test("a succeeded refund for less than the full amount does not complete", async () => {
  const h = harness({ create: refund("succeeded", { amount: 10000 }) });
  assert.equal(await runRefund(h.deps), "refunding");
});

test("a timeout after Stripe accepted the refund reconciles from Stripe's list, never restoring held", async () => {
  const accepted = harness({ create: timeout, list: [refund("pending")] });
  assert.equal(await runRefund(accepted.deps), "refunding");
  assert.deepEqual(accepted.calls.map(c => c[0]), ["create", "list", "apply"]);
  const done = harness({ create: timeout, list: [refund("succeeded")] });
  assert.equal(await runRefund(done.deps), "refunded");
});

test("an unknown outcome with nothing listed, or an unreadable list, stays refunding", async () => {
  const nothing = harness({ create: timeout, list: [] });
  assert.equal(await runRefund(nothing.deps), "refunding");
  assert.ok(!nothing.calls.some(c => c[0] === "apply"));
  const unreadable = harness({ create: timeout, list: new Error("down") });
  assert.equal(await runRefund(unreadable.deps), "refunding");
  assert.ok(!unreadable.calls.some(c => c[0] === "apply"));
});

test("held is restored only on a definitive negative outcome", async () => {
  // Stripe refused the request and lists no refund for the payment.
  const refusedNone = harness({ create: refused, list: [] });
  assert.equal(await runRefund(refusedNone.deps), "held");
  assert.deepEqual(refusedNone.calls.at(-1), ["apply", null, "not_created", null]);
  // Refused because a refund already exists (e.g. made in the dashboard): use that refund instead.
  const refusedExisting = harness({ create: refused, list: [refund("succeeded", { id: "re_dash" })] });
  assert.equal(await runRefund(refusedExisting.deps), "refunded");
  // Stripe reported the refund failed or was cancelled.
  for (const status of ["failed", "canceled"]) {
    assert.equal(await runRefund(harness({ create: refund(status) }).deps), "held", status);
  }
});

test("resuming retrieves the known refund instead of creating another", async () => {
  for (const [status, expected] of [["pending", "refunding"], ["succeeded", "refunded"], ["failed", "held"]]) {
    const h = harness({ begin: { ...row, stripe_refund_id: "re_1", resumed: true }, retrieve: refund(status) });
    assert.equal(await runRefund(h.deps), expected, status);
    assert.ok(!h.calls.some(c => c[0] === "create"), "no new refund");
  }
  // Replay when the known refund cannot be retrieved: stays refunding.
  const h = harness({ begin: { ...row, stripe_refund_id: "re_1", resumed: true }, retrieve: timeout, list: new Error("down") });
  assert.equal(await runRefund(h.deps), "refunding");
});

test("Stripe failures are definitive only for real refusals", () => {
  assert.equal(isDefinitiveStripeFailure(refused), true);
  for (const error of [timeout, { status: 409 }, { status: 429 }, { status: 500 }, { status: 503 }, null, {}]) {
    assert.equal(isDefinitiveStripeFailure(error), false);
  }
});

test("refund details for webhooks carry the cumulative succeeded amount", async () => {
  const list = async () => [refund("succeeded", { id: "re_a", amount: 10000 }), refund("succeeded", { id: "re_b", amount: 5000 }), refund("failed", { id: "re_c", amount: 3000 }), { id: "bad" }];
  assert.deepEqual(await refundsForPaymentIntent(list, "pi_1"), [
    { id: "re_a", status: "succeeded", amount: 10000, totalRefunded: 15000 },
    { id: "re_b", status: "succeeded", amount: 5000, totalRefunded: 15000 },
    { id: "re_c", status: "failed", amount: 3000, totalRefunded: 15000 },
  ]);
  await assert.rejects(refundsForPaymentIntent(async () => { throw new Error("down"); }, "pi_1"), /down/);
});
