import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { handleStripeWebhook } from "../../src/server/payments/stripe-webhook.mjs";

// Route-level tests for #196 review: verified source, account context and mode decide what can be written.
const platformSecret = "whsec_platformsecret123", connectSecret = "whsec_connectsecret456";
const sign = (body, secret) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`; };
const session = {
  object: "checkout.session", id: "cs_test_abc123", mode: "payment", payment_status: "paid", payment_intent: "pi_test123", amount_total: 25300, currency: "aud", livemode: false,
  metadata: { skycar_payment_id: "11111111-1111-4111-8111-111111111111", skycar_journey_id: "22222222-2222-4222-8222-222222222222" },
};
const account = { object: "account", id: "acct_tech1", capabilities: { transfers: "active" }, payouts_enabled: true };
const evt = (type, object, extra = {}) => JSON.stringify({ id: "evt_1", object: "event", type, livemode: false, data: { object }, ...extra });

async function deliver({ body, source, signedWith, expectLive = false, secret }) {
  const writes = [];
  const status = await handleStripeWebhook({
    raw: body, signature: sign(body, signedWith), source, secret: secret === undefined ? (source === "platform" ? platformSecret : connectSecret) : secret, expectLive,
    handlers: { checkoutPaid: async p => writes.push(["checkoutPaid", p.sessionId]), accountUpdated: async a => writes.push(["accountUpdated", a.id]), chargeRefunded: async c => writes.push(["chargeRefunded", c.id]) },
  });
  return { status, writes };
}

test("a platform-signed Checkout payment is recorded", async () => {
  for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded"]) {
    assert.deepEqual(await deliver({ body: evt(type, session), source: "platform", signedWith: platformSecret }), { status: 200, writes: [["checkoutPaid", "cs_test_abc123"]] });
  }
});

test("a Connect-signed account.updated for the same account updates payout readiness", async () => {
  assert.deepEqual(await deliver({ body: evt("account.updated", account, { account: "acct_tech1" }), source: "connect", signedWith: connectSecret }),
    { status: 200, writes: [["accountUpdated", "acct_tech1"]] });
});

test("cross-source events never write", async () => {
  // Checkout success from a connected account, delivered to the Connect endpoint.
  for (const type of ["checkout.session.completed", "checkout.session.async_payment_succeeded"]) {
    assert.deepEqual(await deliver({ body: evt(type, session, { account: "acct_tech1" }), source: "connect", signedWith: connectSecret }), { status: 200, writes: [] });
  }
  // Checkout success carrying a connected-account context, even if signed for the platform endpoint.
  assert.deepEqual(await deliver({ body: evt("checkout.session.completed", session, { account: "acct_tech1" }), source: "platform", signedWith: platformSecret }), { status: 200, writes: [] });
  // account.updated on the platform endpoint.
  assert.deepEqual(await deliver({ body: evt("account.updated", account, { account: "acct_tech1" }), source: "platform", signedWith: platformSecret }), { status: 200, writes: [] });
  // account.updated whose object is a different account from the event's account.
  assert.deepEqual(await deliver({ body: evt("account.updated", { ...account, id: "acct_other" }, { account: "acct_tech1" }), source: "connect", signedWith: connectSecret }), { status: 200, writes: [] });
  assert.deepEqual(await deliver({ body: evt("account.updated", account), source: "connect", signedWith: connectSecret }), { status: 200, writes: [] });
  // Signed with the other endpoint's secret: rejected outright.
  assert.equal((await deliver({ body: evt("checkout.session.completed", session), source: "platform", signedWith: connectSecret })).status, 400);
  assert.equal((await deliver({ body: evt("account.updated", account, { account: "acct_tech1" }), source: "connect", signedWith: platformSecret })).status, 400);
});

test("wrong-mode events never write", async () => {
  assert.deepEqual(await deliver({ body: evt("checkout.session.completed", session), source: "platform", signedWith: platformSecret, expectLive: true }), { status: 200, writes: [] });
  assert.deepEqual(await deliver({ body: evt("checkout.session.completed", { ...session, livemode: true }), source: "platform", signedWith: platformSecret }), { status: 200, writes: [] });
  assert.deepEqual(await deliver({ body: evt("account.updated", account, { account: "acct_tech1" }), source: "connect", signedWith: connectSecret, expectLive: true }), { status: 200, writes: [] });
  assert.deepEqual(await deliver({ body: JSON.stringify({ ...JSON.parse(evt("checkout.session.completed", session)), livemode: undefined }), source: "platform", signedWith: platformSecret }), { status: 200, writes: [] });
});

test("missing secrets, bad signatures and unpaid sessions do not write", async () => {
  assert.deepEqual(await deliver({ body: evt("checkout.session.completed", session), source: "platform", signedWith: platformSecret, secret: null }), { status: 503, writes: [] });
  assert.deepEqual(await deliver({ body: evt("checkout.session.completed", { ...session, payment_status: "unpaid" }), source: "platform", signedWith: platformSecret }), { status: 200, writes: [] });
  assert.deepEqual(await deliver({ body: evt("payment_intent.succeeded", { object: "payment_intent" }), source: "platform", signedWith: platformSecret }), { status: 200, writes: [] });
});

test("dashboard refunds are recorded only from the platform endpoint in the right mode", async () => {
  const charge = { object: "charge", id: "ch_1", refunded: true, payment_intent: "pi_test123", amount_refunded: 25300, livemode: false, refunds: { data: [{ id: "re_1" }] } };
  assert.deepEqual(await deliver({ body: evt("charge.refunded", charge), source: "platform", signedWith: platformSecret }), { status: 200, writes: [["chargeRefunded", "ch_1"]] });
  assert.deepEqual(await deliver({ body: evt("charge.refunded", charge, { account: "acct_tech1" }), source: "platform", signedWith: platformSecret }), { status: 200, writes: [] });
  assert.deepEqual(await deliver({ body: evt("charge.refunded", charge, { account: "acct_tech1" }), source: "connect", signedWith: connectSecret }), { status: 200, writes: [] });
  assert.deepEqual(await deliver({ body: evt("charge.refunded", charge), source: "platform", signedWith: platformSecret, expectLive: true }), { status: 200, writes: [] });
});
