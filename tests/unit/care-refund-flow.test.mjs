import test from "node:test";
import assert from "node:assert/strict";
import { runRefund, runRefundCheck, readRefundCommand, readRefund, readRefunds, isDefinitiveStripeFailure } from "../../src/server/care/refund-flow.mjs";

const A1 = "11111111-1111-4111-8111-111111111111";
const A0 = "00000000-0000-4000-8000-000000000000";
const begun = (extra = {}) => ({ payment_id: "pay-1", stripe_payment_intent_id: "pi_1", amount_cents: 25300, stripe_refund_id: null, attempt_id: A1, source: "skycar", resumed: false, ...extra });
const refund = (id, status, amount = 25300, attempt = A1) => ({ id, status, amount, metadata: attempt ? { skycar_refund_attempt: attempt } : {} });
const timeout = new Error("timeout");
const refused = Object.assign(new Error("refused"), { status: 400 });

function deps(overrides = {}) {
  const calls = [];
  return {
    calls,
    begin: async () => begun(),
    createRefund: async input => { calls.push(["create", input.attemptId]); return refund("re_new", "succeeded"); },
    retrieveRefund: async id => { calls.push(["retrieve", id]); return refund(id, "succeeded"); },
    listRefunds: async () => { calls.push(["list"]); return []; },
    apply: async (...args) => { calls.push(["apply", ...args]); return args[3] === "succeeded" ? "refunded" : "refunding"; },
    sync: async (...args) => { calls.push(["sync", ...args]); return "refunding"; },
    isDefinitiveFailure: isDefinitiveStripeFailure,
    ...overrides,
  };
}

test("the refund is created with the current attempt and only that attempt's result is applied", async () => {
  const d = deps();
  assert.equal(await runRefund(d), "refunded");
  assert.deepEqual(d.calls, [["create", A1], ["apply", "pay-1", A1, "re_new", "succeeded", 25300]]);
  const pending = deps({ createRefund: async () => refund("re_new", "pending") });
  assert.equal(await runRefund(pending), "refunding");
  const action = deps({ createRefund: async () => refund("re_new", "requires_action") });
  assert.equal(await runRefund(action), "refunding");
});

test("a resumed attempt retrieves its known refund", async () => {
  const d = deps({ begin: async () => begun({ stripe_refund_id: "re_known", resumed: true }) });
  assert.equal(await runRefund(d), "refunded");
  assert.deepEqual(d.calls[0], ["retrieve", "re_known"]);
});

test("a failed or cancelled attempt is reconciled against the full list, not reverted directly", async () => {
  for (const status of ["failed", "canceled"]) {
    const list = [refund("re_new", status), refund("re_dash", "pending", 25300, null)];
    const d = deps({ createRefund: async () => refund("re_new", status), listRefunds: async () => list });
    assert.equal(await runRefund(d), "refunding");
    assert.deepEqual(d.calls.at(-1), ["sync", "pi_1", list.map(readRefund), false]);
    assert.ok(!d.calls.some(c => c[0] === "apply"));
  }
});

test("timeout with no saved refund id and an older failed refund: the old refund never settles this attempt (review of #197)", async () => {
  const older = refund("re_old", "failed", 25300, A0);
  const d = deps({ createRefund: async () => { throw timeout; }, listRefunds: async () => [older] });
  assert.equal(await runRefund(d), "refunding");
  assert.ok(!d.calls.some(c => c[0] === "apply"), "nothing applied for another attempt");
  assert.deepEqual(d.calls.at(-1), ["sync", "pi_1", [readRefund(older)], false], "not reported as not created after a timeout");
});

test("an older partial refund plus a new timeout stays refunding", async () => {
  const list = [refund("re_part", "succeeded", 10000, null)];
  const d = deps({ createRefund: async () => { throw timeout; }, listRefunds: async () => list });
  assert.equal(await runRefund(d), "refunding");
  assert.equal(d.calls.at(-1)[3], false);
});

test("a response for a different attempt is treated as unclear", async () => {
  const d = deps({ createRefund: async () => refund("re_other", "succeeded", 25300, A0) });
  assert.equal(await runRefund(d), "refunding");
  assert.ok(!d.calls.some(c => c[0] === "apply"));
});

test("Stripe refusing the create is reported as not created only when no refund id is known", async () => {
  const d = deps({ createRefund: async () => { throw refused; } });
  await runRefund(d);
  assert.deepEqual(d.calls.at(-1), ["sync", "pi_1", [], true]);
  const known = deps({ begin: async () => begun({ stripe_refund_id: "re_known" }), retrieveRefund: async () => { throw refused; } });
  await runRefund(known);
  assert.equal(known.calls.at(-1)[3], false);
});

test("if Stripe's list cannot be read, the refund stays refunding", async () => {
  const d = deps({ createRefund: async () => { throw refused; }, listRefunds: async () => { throw timeout; } });
  assert.equal(await runRefund(d), "refunding");
  assert.ok(!d.calls.some(c => c[0] === "sync"));
  const unreadable = deps({ createRefund: async () => { throw timeout; }, listRefunds: async () => [{ id: "re_x", status: "weird", amount: 1 }] });
  assert.equal(await runRefund(unreadable), "refunding");
});

test("a dashboard refund is only re-checked, never re-sent", async () => {
  const list = [refund("re_dash", "pending", 25300, null)];
  const d = deps({ begin: async () => begun({ attempt_id: null, source: "stripe_dashboard", stripe_refund_id: "re_dash", resumed: true }), listRefunds: async () => list });
  assert.equal(await runRefund(d), "refunding");
  assert.deepEqual(d.calls.map(c => c[0]), ["sync"], "no create, retrieve or apply");
});

test("refund details are read strictly, with the Skycar attempt from metadata", async () => {
  assert.deepEqual(readRefund(refund("re_1", "pending")), { id: "re_1", status: "pending", amount: 25300, attempt: A1 });
  assert.deepEqual(readRefund({ id: "re_2", status: "succeeded", amount: 100, metadata: { skycar_refund_attempt: "nope" } }).attempt, null);
  for (const bad of [null, { id: "x", status: "pending", amount: 1 }, { id: "re_1", status: "unknown", amount: 1 }, { id: "re_1", status: "pending", amount: -1 }]) {
    assert.throws(() => readRefund(bad), /UNREADABLE_REFUND/);
  }
  assert.deepEqual(await readRefunds(async () => [refund("re_1", "failed", 5, null)], "pi_1"), [{ id: "re_1", status: "failed", amount: 5, attempt: null }]);
  await assert.rejects(readRefunds(async () => { throw new Error("down"); }, "pi_1"), /down/);
});

test("only definite 4xx refusals count as failures", () => {
  for (const status of [400, 402, 403, 404]) assert.equal(isDefinitiveStripeFailure({ status }), true);
  for (const status of [409, 429, 500, 502, undefined]) assert.equal(isDefinitiveStripeFailure({ status }), false);
  assert.equal(isDefinitiveStripeFailure(new Error("timeout")), false);
});

const checkDeps = ({ row, status = "held", ...overrides } = {}) => {
  const d = deps(overrides);
  delete d.begin;
  return { ...d, resume: async () => row ?? null, currentStatus: async () => status };
};

test("checking when the refund has already failed sends nothing and reports the payment as held", async () => {
  for (const status of ["held", "refunded"]) {
    const d = checkDeps({ status });
    assert.equal(await runRefundCheck(d), status);
    assert.deepEqual(d.calls, [], "no Stripe or database refund call");
  }
});

test("checking refuses to act on a refund that was only just started", async () => {
  const d = checkDeps({ row: begun({ resumed: false }) });
  await assert.rejects(runRefundCheck(d), /UNAVAILABLE/);
  assert.deepEqual(d.calls, []);
});

test("checking a refund in progress reads it, and reports a failure as held", async () => {
  const known = checkDeps({ row: begun({ stripe_refund_id: "re_known", resumed: true }) });
  assert.equal(await runRefundCheck(known), "refunded");
  assert.deepEqual(known.calls.map(c => c[0]), ["retrieve", "apply"]);
  for (const outcome of ["held", "partial"]) {
    const failed = checkDeps({ row: begun({ stripe_refund_id: "re_known", resumed: true }), retrieveRefund: async id => refund(id, "failed"), sync: async () => outcome });
    assert.equal(await runRefundCheck(failed), "held");
  }
});

test("a resumed attempt Stripe already has is never sent again, even without a saved refund id", async () => {
  const list = [refund("re_mine", "failed")];
  const d = checkDeps({ row: begun({ resumed: true }), listRefunds: async () => list });
  await runRefundCheck(d);
  assert.deepEqual(d.calls, [["sync", "pi_1", list.map(readRefund), false]]);
  const unreadable = checkDeps({ row: begun({ resumed: true }), listRefunds: async () => { throw timeout; } });
  assert.equal(await runRefundCheck(unreadable), "refunding");
  assert.deepEqual(unreadable.calls, [], "nothing is sent when Stripe cannot be read");
});

test("a resumed attempt Stripe never received is completed with the same attempt id", async () => {
  const d = checkDeps({ row: begun({ resumed: true }) });
  assert.equal(await runRefundCheck(d), "refunded");
  assert.deepEqual(d.calls.slice(0, 2), [["list"], ["create", A1]]);
});

test("only refund_payment with a staff reason can approve a refund", () => {
  assert.deepEqual(readRefundCommand("check_refund", {}), { kind: "check" });
  assert.deepEqual(readRefundCommand("refund_payment", { reason: "Customer cancelled." }), { kind: "refund", reason: "Customer cancelled." });
  assert.deepEqual(readRefundCommand("refund_payment", { reason: "Re-checking the refund already approved." }), { kind: "check" }, "a page opened before this fix");
  for (const [action, payload] of [["check_refund", { reason: "x" }], ["check_refund", null], ["refund_payment", {}], ["refund_payment", { reason: 1 }], ["refund_payment", { reason: "x", extra: 1 }], ["refund_payment", []], ["cancel", {}]]) {
    assert.equal(readRefundCommand(action, payload), null);
  }
});
