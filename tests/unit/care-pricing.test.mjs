import test from "node:test";
import assert from "node:assert/strict";
import { careJobPrice, careTechnicianPayout, MAX_TECHNICIAN_PRICE_CENTS } from "../../src/domain/care/pricing.mjs";

test("a $200 technician price becomes a single $253 customer total", () => {
  assert.deepEqual(careJobPrice(20000), {
    currency: "AUD",
    technician_price_cents: 20000,
    service_fee_cents: 3000,
    subtotal_excluding_gst_cents: 23000,
    gst_cents: 2300,
    total_cents: 25300,
  });
});

test("each step rounds half up to whole cents and the parts always add up", () => {
  // 15% of $1.10 is 16.5c -> 17c; GST on $1.27 is 12.7c -> 13c.
  assert.deepEqual(careJobPrice(110), {
    currency: "AUD", technician_price_cents: 110, service_fee_cents: 17,
    subtotal_excluding_gst_cents: 127, gst_cents: 13, total_cents: 140,
  });
  for (const price of [1, 2, 3, 7, 33, 99, 101, 12345, 99999, 2500033, MAX_TECHNICIAN_PRICE_CENTS]) {
    const p = careJobPrice(price);
    assert.equal(p.technician_price_cents + p.service_fee_cents, p.subtotal_excluding_gst_cents);
    assert.equal(p.subtotal_excluding_gst_cents + p.gst_cents, p.total_cents);
    assert.ok(Number.isSafeInteger(p.total_cents) && p.total_cents >= price && p.total_cents <= 100000000);
    assert.ok(Math.abs(p.service_fee_cents - price * 0.15) <= 0.5);
    assert.ok(Math.abs(p.gst_cents - p.subtotal_excluding_gst_cents * 0.1) <= 0.5);
  }
});

test("prices outside whole positive cents within the quote limit are rejected", () => {
  for (const value of [0, -1, 1.5, NaN, Infinity, "20000", null, undefined, MAX_TECHNICIAN_PRICE_CENTS + 1]) {
    assert.throws(() => careJobPrice(value), /Unsupported technician price/);
  }
});

test("technicians are paid their full price, plus GST only when GST-registered", () => {
  assert.deepEqual(careTechnicianPayout(20000, { gstRegistered: true }),
    { currency: "AUD", technician_price_cents: 20000, gst_cents: 2000, total_cents: 22000 });
  assert.deepEqual(careTechnicianPayout(20000, { gstRegistered: false }),
    { currency: "AUD", technician_price_cents: 20000, gst_cents: 0, total_cents: 20000 });
  for (const bad of [[0, { gstRegistered: true }], [20000, {}], [20000, { gstRegistered: "yes" }]]) {
    assert.throws(() => careTechnicianPayout(...bad), /Unsupported technician payout/);
  }
});

test("Skycar keeps the 15% fee whether or not the technician is GST-registered", () => {
  for (const price of [20000, 110, 12345]) {
    const job = careJobPrice(price);
    for (const gstRegistered of [true, false]) {
      const payout = careTechnicianPayout(price, { gstRegistered });
      // Net GST to the ATO is GST collected minus any GST credit for the technician's invoice.
      const netGst = job.gst_cents - payout.gst_cents;
      assert.equal(job.total_cents - payout.total_cents - netGst, job.service_fee_cents);
    }
  }
});
