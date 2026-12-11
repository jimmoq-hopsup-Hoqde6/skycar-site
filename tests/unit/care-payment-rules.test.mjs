import test from "node:test";
import assert from "node:assert/strict";
import { paymentAllowsWorkStart } from "../../src/domain/care/payment-rules.mjs";

test("work starts only when the customer's payment is held by Skycar", () => {
  assert.equal(paymentAllowsWorkStart([{ status: "held", amount_cents: 25300 }]), true);
  for (const rows of [[], [{ status: "awaiting_payment" }], [{ status: "refunded" }], [null], [{}], null, undefined, "held",
    [{ status: "held" }, { status: "held" }]]) {
    assert.equal(paymentAllowsWorkStart(rows), false, JSON.stringify(rows));
  }
});

import { technicianStartGate } from "../../src/domain/care/payment-rules.mjs";

// Regression for the #194 review: the payment must never be read for a technician who is not assigned.
function gate(access, payment) {
  const calls = [];
  const run = technicianStartGate({
    readAccess: async () => { calls.push("access"); if (access instanceof Error) throw access; return access; },
    readPayment: async () => { calls.push("payment"); if (payment instanceof Error) throw payment; return payment; },
  });
  return { run, calls };
}

test("unassigned or invited-only technicians get NOT_FOUND and the payment is never read", async () => {
  for (const access of ["invited", undefined, null, "selected ", "SELECTED"]) {
    for (const payment of ["held", "not_paid", "unavailable"]) {
      const { run, calls } = gate(access, payment);
      assert.equal(await run, "NOT_FOUND", `${access}/${payment}`);
      assert.deepEqual(calls, ["access"], `payment read for ${access}`);
    }
  }
});

test("a technician who has lost the job gets the access error and the payment is never read", async () => {
  const lost = Object.assign(new Error("NOT_FOUND"), { code: "NOT_FOUND" });
  const { run, calls } = gate(lost, "held");
  await assert.rejects(run, /NOT_FOUND/);
  assert.deepEqual(calls, ["access"]);
});

test("the assigned technician starts only when the payment is held", async () => {
  for (const [payment, expected] of [["held", null], ["not_paid", "PAYMENT_REQUIRED"], ["unavailable", "UNAVAILABLE"], [undefined, "UNAVAILABLE"]]) {
    const { run, calls } = gate("selected", payment);
    assert.equal(await run, expected, String(payment));
    assert.deepEqual(calls, ["access", "payment"]);
  }
});

test("an unreadable payment for the assigned technician does not allow the start", async () => {
  const { run } = gate("selected", new Error("database down"));
  await assert.rejects(run, /database down/);
});
