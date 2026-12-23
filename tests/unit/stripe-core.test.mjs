import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { careCheckoutParams, stripeSecretKey, stripeWebhookSecret, verifyStripeEvent, paidCareCheckout, stripeFailureLog, stripeForm } from "../../src/server/payments/stripe-core.mjs";

const secret = "whsec_testsecretvalue123";
const sign = (body, t, key = secret) => `t=${t},v1=${createHmac("sha256", key).update(`${t}.${body}`).digest("hex")}`;
const event = { id: "evt_1", type: "checkout.session.completed", data: { object: { id: "cs_test_a" } } };

test("test keys only outside production, live keys only in production", () => {
  assert.equal(stripeSecretKey(" 'sk_test_abcdefghijkl' ", "staging"), "sk_test_abcdefghijkl");
  assert.equal(stripeSecretKey("sk_live_abcdefghijkl", "production"), "sk_live_abcdefghijkl");
  for (const [key, env] of [["sk_live_abcdefghijkl", "staging"], ["sk_test_abcdefghijkl", "production"], ["pk_test_abcdefghijkl", "demo"], ["", "demo"], [undefined, "demo"]]) {
    assert.throws(() => stripeSecretKey(key, env), /STRIPE_SECRET_KEY/);
  }
  assert.equal(stripeWebhookSecret(secret), secret);
  assert.throws(() => stripeWebhookSecret("sk_test_abcdefghijkl"), /STRIPE_WEBHOOK_SECRET/);
});

test("a correctly signed recent event is accepted", () => {
  const body = JSON.stringify(event);
  assert.deepEqual(verifyStripeEvent(body, sign(body, 1000), secret, { nowSeconds: 1100 }), event);
  // Several v1 signatures (secret rotation): any match is enough.
  assert.ok(verifyStripeEvent(body, `${sign(body, 1000, "whsec_oldsecretvalue99")},v1=${sign(body, 1000).split("v1=")[1]}`, secret, { nowSeconds: 1000 }));
});

test("tampered, stale, unsigned or malformed events are rejected", () => {
  const body = JSON.stringify(event);
  assert.equal(verifyStripeEvent(body.replace("cs_test_a", "cs_test_b"), sign(body, 1000), secret, { nowSeconds: 1000 }), null, "body changed");
  assert.equal(verifyStripeEvent(body, sign(body, 1000, "whsec_wrongsecret12345"), secret, { nowSeconds: 1000 }), null, "wrong secret");
  assert.equal(verifyStripeEvent(body, sign(body, 1000), secret, { nowSeconds: 1301 }), null, "older than five minutes");
  assert.equal(verifyStripeEvent(body, sign(body, 1400), secret, { nowSeconds: 1000 }), null, "too far in the future");
  assert.equal(verifyStripeEvent(body, "t=1000", secret, { nowSeconds: 1000 }), null, "no signature");
  assert.equal(verifyStripeEvent(body, "garbage", secret, { nowSeconds: 1000 }), null);
  assert.equal(verifyStripeEvent(body, null, secret, { nowSeconds: 1000 }), null);
  const notJson = "not json";
  assert.equal(verifyStripeEvent(notJson, sign(notJson, 1000), secret, { nowSeconds: 1000 }), null, "signed but not an event");
});

const session = {
  object: "checkout.session", id: "cs_test_abc123", mode: "payment", payment_status: "paid", payment_intent: "pi_test123",
  amount_total: 25300, currency: "aud",
  metadata: { skycar_payment_id: "11111111-1111-4111-8111-111111111111", skycar_journey_id: "22222222-2222-4222-8222-222222222222" },
};

test("only paid Skycar Care checkout sessions are read", () => {
  assert.deepEqual(paidCareCheckout(session), {
    paymentId: "11111111-1111-4111-8111-111111111111", journeyId: "22222222-2222-4222-8222-222222222222",
    sessionId: "cs_test_abc123", paymentIntentId: "pi_test123", amountCents: 25300, currency: "aud",
  });
  assert.equal(paidCareCheckout({ ...session, payment_intent: { id: "pi_test123" } }).paymentIntentId, "pi_test123");
  for (const bad of [
    { ...session, payment_status: "unpaid" }, { ...session, mode: "subscription" }, { ...session, metadata: {} },
    { ...session, metadata: { ...session.metadata, skycar_payment_id: "x" } }, { ...session, payment_intent: null },
    { ...session, amount_total: 0 }, { ...session, id: "cs_bad" }, { ...session, object: "payment_intent" }, null,
  ]) assert.equal(paidCareCheckout(bad), null);
});

test("nested parameters are form encoded for Stripe", () => {
  assert.equal(decodeURIComponent(stripeForm({ mode: "payment", line_items: [{ price_data: { currency: "aud", unit_amount: 25300 }, quantity: 1 }], metadata: { a: "b" }, skip: undefined })),
    "mode=payment&line_items[0][price_data][currency]=aud&line_items[0][price_data][unit_amount]=25300&line_items[0][quantity]=1&metadata[a]=b");
});

test("a Care payment requests an embedded Checkout page for the confirmed quote", () => {
  const returnUrl = "https://skycar.example/care/journey/test?checkout_session={CHECKOUT_SESSION_ID}";
  const params = new URLSearchParams(stripeForm(careCheckoutParams({
    paymentId: session.metadata.skycar_payment_id,
    journeyId: session.metadata.skycar_journey_id,
    amountCents: 25300,
    description: "Mazda bumper repair",
    returnUrl,
  })));

  assert.equal(params.get("ui_mode"), "embedded_page");
  assert.equal(params.get("mode"), "payment");
  assert.equal(params.get("line_items[0][price_data][currency]"), "aud");
  assert.equal(params.get("line_items[0][price_data][unit_amount]"), "25300");
  assert.equal(params.get("return_url"), returnUrl);
  assert.equal(params.get("metadata[skycar_journey_id]"), session.metadata.skycar_journey_id);
  assert.equal(params.get("payment_intent_data[metadata][skycar_payment_id]"), session.metadata.skycar_payment_id);
});

import { accountReadyForPayouts, technicianAccountParams, technicianTransferParams } from "../../src/server/payments/stripe-core.mjs";

test("a technician account is ready only when transfers are active and payouts are enabled", () => {
  const ready = { object: "account", id: "acct_123abc", capabilities: { transfers: "active" }, payouts_enabled: true };
  assert.equal(accountReadyForPayouts(ready), true);
  for (const bad of [{ ...ready, capabilities: { transfers: "pending" } }, { ...ready, payouts_enabled: false }, { ...ready, id: "x" }, { ...ready, object: "customer" }, null, {}]) {
    assert.equal(accountReadyForPayouts(bad), false);
  }
});

test("technician accounts are Australian Express accounts that only receive transfers", () => {
  assert.deepEqual(technicianAccountParams({ expertId: "e1", email: "tech@skycar.example" }), {
    contact_email: "tech@skycar.example", dashboard: "express", identity: { country: "AU" },
    defaults: { responsibilities: { fees_collector: "application", losses_collector: "application" } },
    configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
    metadata: { skycar_expert_id: "e1" },
  });
});

test("payout transfers come from the customer's charge in AUD", () => {
  assert.deepEqual(technicianTransferParams({ payoutId: "p1", journeyId: "j1", amountCents: 22000, destination: "acct_1", sourceCharge: "ch_1" }), {
    amount: 22000, currency: "aud", destination: "acct_1", source_transaction: "ch_1", transfer_group: "care-journey-j1",
    metadata: { skycar_payout_id: "p1", skycar_journey_id: "j1" },
  });
});

import { refundActivityPaymentIntent } from "../../src/server/payments/stripe-core.mjs";

test("refund activity is read from charges and refunds without relying on the charge's refunds list", () => {
  assert.equal(refundActivityPaymentIntent({ object: "charge", payment_intent: "pi_abc", refunded: true }), "pi_abc");
  assert.equal(refundActivityPaymentIntent({ object: "charge", payment_intent: { id: "pi_abc" }, refunded: false, amount_refunded: 100 }), "pi_abc");
  assert.equal(refundActivityPaymentIntent({ object: "refund", id: "re_1", payment_intent: "pi_abc", status: "pending" }), "pi_abc");
  for (const bad of [{ object: "charge", payment_intent: null }, { object: "payment_intent", id: "pi_abc" }, { object: "refund", payment_intent: "x" }, null]) {
    assert.equal(refundActivityPaymentIntent(bad), null);
  }
});

test("a refused Stripe request is logged with its reason but no ids, emails or keys", () => {
  assert.deepEqual(stripeFailureLog({
    method: "POST", path: "checkout/sessions/cs_test_a1B2/expire", status: 400, requestId: "req_1",
    body: { error: { type: "invalid_request_error", code: "email_invalid", message: "Invalid email: a.b@example.com with sk_test_abc123, sorry" } },
  }), {
    event: "stripe_request_failed", method: "POST", path: "checkout/sessions/:id/expire", status: 400, type: "invalid_request_error",
    code: "email_invalid", reason: "Invalid email: [email] with [key], sorry", stripe_request_id: "req_1",
  });
  for (const body of [null, "x", {}, { error: "x" }]) {
    assert.deepEqual(stripeFailureLog({ method: "GET", path: "accounts", status: 500, requestId: null, body }),
      { event: "stripe_request_failed", method: "GET", path: "accounts", status: 500, type: null, code: null, reason: null, stripe_request_id: null });
  }
});
