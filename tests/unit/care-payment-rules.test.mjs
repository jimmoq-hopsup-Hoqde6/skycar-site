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
