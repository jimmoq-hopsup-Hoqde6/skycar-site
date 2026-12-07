import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { formEncode, createStripeClient, verifyStripeWebhook, platformFeeCents, StripeError } from '../../src/server/payments/stripe.mjs';
import { priceFor, paymentStatus, startCheckout, handleStripeEvent, payoutOnboardingLink, payoutStatus, releasePayment, PaymentError } from '../../src/server/payments/payment-service.mjs';

const J = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const Q = '9b2c1a7e-3d4f-4e5a-8b6c-7d8e9f0a1b2c';
const E = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const config = { feeBps: 1500, mode: 'commission' };

test('fee: 15% of the quote, rounded to the cent', () => {
  assert.equal(platformFeeCents(20000, 1500), 3000);
  assert.equal(platformFeeCents(9999, 1500), 1500);
  assert.throws(() => platformFeeCents(0, 1500), StripeError);
  assert.throws(() => platformFeeCents(100, 6000), StripeError);
  assert.deepEqual(priceFor(20000, config), { amountCents: 20000, platformFeeCents: 3000, technicianCents: 17000, serviceFeeCents: 0 });
  assert.deepEqual(priceFor(20000, { feeBps: 1500, mode: 'customer_fee' }), { amountCents: 23000, platformFeeCents: 3000, technicianCents: 20000, serviceFeeCents: 3000 });
  assert.throws(() => priceFor(20000, { feeBps: 1500, mode: 'other' }), PaymentError);
});

test('Stripe form encoding nests objects and arrays', () => {
  assert.equal(decodeURIComponent(formEncode({ a: 1, b: { c: 'x', d: [{ e: true }] }, skip: undefined }).toString()), 'a=1&b[c]=x&b[d][0][e]=true');
});

test('checkout holds the money in Skycar’s balance (no transfer at payment time)', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ id: 'cs_test_abcdef', client_secret: 'cs_test_abcdef_secret_x' }) }; };
  const stripe = createStripeClient({ secretKey: 'sk_test_1234567890abc', fetchImpl });
  await stripe.createEmbeddedCheckout({ journeyId: J, quoteId: Q, amountCents: 20000, platformFeeCents: 3000, destination: 'acct_1234567', description: 'Car cleaning — Skycar', returnUrl: 'https://skycar.au/care/journey/x?payment=done', expiresAt: 1800000000 }, 'skycar-checkout-1');
  const body = new URLSearchParams(calls[0].init.body);
  assert.equal(calls[0].url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(calls[0].init.headers['Idempotency-Key'], 'skycar-checkout-1');
  assert.equal(body.get('ui_mode'), 'embedded');
  assert.equal(body.get('line_items[0][price_data][unit_amount]'), '20000');
  assert.equal(body.get('line_items[0][price_data][currency]'), 'aud');
  assert.equal(body.get('payment_intent_data[transfer_group]'), `journey_${J}`);
  assert.equal(body.get('payment_intent_data[transfer_data][destination]'), null, 'no automatic transfer to the technician');
  assert.equal(body.get('payment_intent_data[application_fee_amount]'), null);
  assert.equal(body.get('metadata[skycar_journey_id]'), J);
  assert.throws(() => createStripeClient({ secretKey: 'pk_live_nope' }), /STRIPE_CONFIG_INVALID/);
  const failing = createStripeClient({ secretKey: 'sk_test_1234567890abc', fetchImpl: async () => ({ ok: false, status: 402, json: async () => ({ error: { message: 'card secret text' } }) }) });
  await assert.rejects(failing.retrieveAccount('acct_1234567'), e => e.code === 'STRIPE_REJECTED' && !e.message.includes('secret'));
});

const SECRET = 'whsec_test_secret';
function signed(payload, { secret = SECRET, at = 1_800_000_000 } = {}) {
  const raw = JSON.stringify(payload);
  const sig = createHmac('sha256', secret).update(`${at}.${raw}`).digest('hex');
  return { raw, header: `t=${at},v1=${sig}` };
}

test('webhook signature is verified on the raw body', () => {
  const now = 1_800_000_000 * 1000;
  const { raw, header } = signed({ id: 'evt_123456', type: 'checkout.session.completed' });
  assert.equal(verifyStripeWebhook(raw, header, SECRET, { now }).id, 'evt_123456');
  assert.throws(() => verifyStripeWebhook(raw.replace('completed', 'expired'), header, SECRET, { now }), /WEBHOOK_SIGNATURE_INVALID/);
  assert.throws(() => verifyStripeWebhook(raw, header, 'whsec_other', { now }), /WEBHOOK_SIGNATURE_INVALID/);
  assert.throws(() => verifyStripeWebhook(raw, header, SECRET, { now: now + 301_000 }), /WEBHOOK_SIGNATURE_EXPIRED/);
  assert.throws(() => verifyStripeWebhook(raw, null, SECRET, { now }), /WEBHOOK_SIGNATURE_INVALID/);
  assert.throws(() => verifyStripeWebhook(raw, header, 'sk_wrong', { now }), /WEBHOOK_CONFIG_INVALID/);
});

function memoryStore(overrides = {}) {
  const state = {
    journey: { id: J, state: 'scheduled', completion_review_state: null, expert_id: E, quote: { id: Q, total_price_cents: 20000 }, service: 'cleaning' },
    account: { expert_id: E, stripe_account_id: 'acct_1234567', details_submitted: true, charges_enabled: true, payouts_enabled: true },
    payments: [], events: new Set(), ...overrides,
  };
  const store = {
    state,
    journey: async () => state.journey,
    paidPayment: async () => state.payments.find(p => ['paid', 'released', 'refunded'].includes(p.status)) ?? null,
    openPayment: async () => state.payments.find(p => p.status === 'open') ?? null,
    paymentCount: async () => state.payments.length,
    insertPayment: async row => { state.payments.push({ id: `p${state.payments.length + 1}`, status: 'open', paid_at: null, ...row }); },
    expirePayment: async id => { const p = state.payments.find(x => x.id === id); if (p?.status === 'open') p.status = 'expired'; },
    paymentBySession: async id => state.payments.find(p => p.stripe_checkout_session_id === id) ?? null,
    markPaid: async (id, pi) => { const p = state.payments.find(x => x.id === id); p.status = 'paid'; p.paid_at = 'now'; p.stripe_payment_intent_id = pi; },
    markReleased: async (id, tr, ch) => { const p = state.payments.find(x => x.id === id); if (p.status !== 'paid') return; p.status = 'released'; p.stripe_transfer_id = tr; p.stripe_charge_id = ch; },
    markRefunded: async pi => { const p = state.payments.find(x => x.stripe_payment_intent_id === pi && x.status === 'paid'); if (!p) return false; p.status = 'refunded'; return true; },
    seenEvent: async id => state.events.has(id),
    recordEvent: async id => { state.events.add(id); },
    payoutAccount: async () => state.account,
    insertPayoutAccount: async (expertId, id) => (state.account = { expert_id: expertId, stripe_account_id: id, details_submitted: false, charges_enabled: false, payouts_enabled: false }),
    updatePayoutAccount: async (id, fields) => { if (state.account?.stripe_account_id !== id) return false; Object.assign(state.account, fields); return true; },
  };
  return store;
}
function fakeStripe(overrides = {}) {
  const calls = [];
  let n = 0;
  const stripe = {
    calls,
    createEmbeddedCheckout: async (params, key) => { calls.push(['create', params, key]); n++; return { id: `cs_test_${n}abcdef`, client_secret: `secret_${n}` }; },
    retrieveCheckoutSession: async id => { calls.push(['retrieve', id]); return { id, status: 'open', client_secret: 'secret_reused' }; },
    expireCheckoutSession: async id => { calls.push(['expire', id]); return { id, status: 'expired' }; },
    createExpressAccount: async (p, key) => { calls.push(['account', p, key]); return { id: 'acct_new12345' }; },
    createAccountLink: async p => { calls.push(['link', p]); return { url: 'https://connect.stripe.com/setup/x' }; },
    createLoginLink: async a => { calls.push(['login', a]); return { url: 'https://connect.stripe.com/express/x' }; },
    retrievePaymentIntent: async id => { calls.push(['intent', id]); return { id, latest_charge: 'ch_test_123456' }; },
    createTransfer: async (p, key) => { calls.push(['transfer', p, key]); return { id: 'tr_test_123456' }; },
    retrieveAccount: async id => { calls.push(['getAccount', id]); return { id, details_submitted: true, charges_enabled: true, payouts_enabled: true }; },
    ...overrides,
  };
  return stripe;
}
const start = (store, stripe, now = 1_800_000_000_000) => startCheckout({ store, stripe, journeyId: J, config, returnUrl: 'https://skycar.au/r', now });

test('status: not due before booking, due after, paid once paid', async () => {
  assert.deepEqual(await paymentStatus({ store: memoryStore({ journey: { id: J, state: 'quotes_ready', expert_id: null, quote: null } }), journeyId: J, config }), { status: 'not_due' });
  assert.deepEqual(await paymentStatus({ store: memoryStore(), journeyId: J, config }), { status: 'due', amount_cents: 20000, service_fee_cents: 0 });
  assert.equal((await paymentStatus({ store: memoryStore({ account: { payouts_enabled: false } }), journeyId: J, config })).status, 'unavailable');
  const paid = memoryStore(); paid.state.payments.push({ status: 'paid', amount_cents: 20000, paid_at: '2026-12-08' });
  assert.equal((await paymentStatus({ store: paid, journeyId: J, config })).status, 'paid');
});

test('checkout: created once, reused while open, replaced safely, refused when paid', async () => {
  const store = memoryStore(), stripe = fakeStripe();
  assert.deepEqual(await start(store, stripe), { clientSecret: 'secret_1' });
  const [, params, key] = stripe.calls[0];
  assert.deepEqual([params.amountCents, params.platformFeeCents, params.destination, key], [20000, 3000, 'acct_1234567', `skycar-checkout-${J}-${Q}-1`]);
  assert.deepEqual(await start(store, stripe), { clientSecret: 'secret_reused' }, 'an open checkout is reused');
  assert.equal(store.state.payments.length, 1);

  store.state.journey.quote = { id: Q, total_price_cents: 25000 };
  assert.deepEqual(await start(store, stripe), { clientSecret: 'secret_2' }, 'a changed amount starts a new checkout');
  assert.ok(stripe.calls.some(c => c[0] === 'expire' && c[1] === 'cs_test_1abcdef'), 'the old checkout is closed at Stripe first');
  assert.deepEqual(store.state.payments.map(p => p.status), ['expired', 'open']);

  const done = memoryStore(), completed = fakeStripe({ retrieveCheckoutSession: async id => ({ id, status: 'complete' }) });
  await start(done, fakeStripe());
  await assert.rejects(start(done, completed), e => e.code === 'PAYMENT_PROCESSING', 'a just-paid checkout is not replaced');

  store.state.payments[1].status = 'paid';
  await assert.rejects(start(store, stripe), e => e.code === 'ALREADY_PAID');
  await assert.rejects(start(memoryStore({ journey: { id: J, state: 'review', quote: null } }), stripe), e => e.code === 'NOT_DUE');
  await assert.rejects(start(memoryStore({ account: null }), stripe), e => e.code === 'PAYOUTS_NOT_READY');
});

test('webhook events: paid once, amount checked, duplicates skipped, refunds and accounts tracked', async () => {
  const store = memoryStore(), stripe = fakeStripe();
  await start(store, stripe);
  const session = store.state.payments[0].stripe_checkout_session_id;
  const completed = (id, extra = {}) => ({ id, type: 'checkout.session.completed', data: { object: { id: session, payment_status: 'paid', amount_total: 20000, currency: 'aud', payment_intent: 'pi_test_123456', ...extra } } });
  assert.equal(await handleStripeEvent({ store, event: completed('evt_1abcdef', { payment_status: 'unpaid' }) }), 'not_paid_yet');
  assert.equal(await handleStripeEvent({ store, event: completed('evt_2abcdef', { amount_total: 1 }) }), 'amount_mismatch');
  assert.equal(store.state.payments[0].status, 'open');
  assert.equal(await handleStripeEvent({ store, event: completed('evt_3abcdef') }), 'paid');
  assert.equal(store.state.payments[0].stripe_payment_intent_id, 'pi_test_123456');
  assert.equal(await handleStripeEvent({ store, event: completed('evt_3abcdef') }), 'duplicate');
  assert.equal(await handleStripeEvent({ store, event: completed('evt_4abcdef') }), 'already_paid');
  assert.equal(await handleStripeEvent({ store, event: { id: 'evt_5abcdef', type: 'charge.refunded', data: { object: { refunded: false, payment_intent: 'pi_test_123456' } } } }), 'partial_refund_ignored');
  assert.equal(await handleStripeEvent({ store, event: { id: 'evt_6abcdef', type: 'charge.refunded', data: { object: { refunded: true, payment_intent: 'pi_test_123456' } } } }), 'refunded');
  assert.equal(store.state.payments[0].status, 'refunded');
  store.state.account.charges_enabled = false;
  assert.equal(await handleStripeEvent({ store, event: { id: 'evt_7abcdef', type: 'account.updated', data: { object: { id: 'acct_1234567', details_submitted: true, charges_enabled: true, payouts_enabled: true } } } }), 'account_updated');
  assert.equal(store.state.account.charges_enabled, true);
  assert.equal(await handleStripeEvent({ store, event: { id: 'evt_8abcdef', type: 'invoice.paid', data: { object: {} } } }), 'ignored');
});

test('a failed webhook step is not recorded, so Stripe can retry it', async () => {
  const store = memoryStore(), stripe = fakeStripe();
  await start(store, stripe);
  const session = store.state.payments[0].stripe_checkout_session_id;
  const event = { id: 'evt_retry1', type: 'checkout.session.completed', data: { object: { id: session, payment_status: 'paid', amount_total: 20000, currency: 'aud', payment_intent: 'pi_test_9' } } };
  const markPaid = store.markPaid;
  store.markPaid = async () => { throw new PaymentError('UNAVAILABLE'); };
  await assert.rejects(handleStripeEvent({ store, event }));
  assert.equal(store.state.events.has('evt_retry1'), false);
  store.markPaid = markPaid;
  assert.equal(await handleStripeEvent({ store, event }), 'paid');
});

test('technician payouts: account created once, then onboarding or dashboard link', async () => {
  const store = memoryStore({ account: null }), stripe = fakeStripe();
  const expert = { id: E, business_name: 'Shine Mobile' };
  const args = { store, stripe, expert, email: 'tech@example.com', refreshUrl: 'https://skycar.au/technician/payouts?retry=1', returnUrl: 'https://skycar.au/technician/payouts?done=1' };
  assert.deepEqual(await payoutStatus({ store, stripe, expertId: E }), { status: 'not_started' });
  assert.equal((await payoutOnboardingLink(args)).url, 'https://connect.stripe.com/setup/x');
  assert.equal(stripe.calls.filter(c => c[0] === 'account').length, 1);
  assert.equal(stripe.calls.find(c => c[0] === 'account')[2], `skycar-connect-${E}`);
  await payoutOnboardingLink(args);
  assert.equal(stripe.calls.filter(c => c[0] === 'account').length, 1, 'never a second connected account');
  assert.deepEqual(await payoutStatus({ store, stripe, expertId: E }), { status: 'ready' }, 'status refreshes from Stripe');
  assert.equal((await payoutOnboardingLink(args)).url, 'https://connect.stripe.com/express/x', 'ready accounts get their Stripe dashboard');
});

test('wiring: off by default; card data never touches Skycar', () => {
  assert.match(readFileSync('src/server/payments/config.ts', 'utf8'), /process\.env\.PAYMENTS_STRIPE === 'on'/);
  const webhook = readFileSync('src/app/api/v1/payments/stripe/webhook/route.ts', 'utf8');
  assert.match(webhook, /verifyStripeWebhook\(raw/);
  const ui = readFileSync('src/features/care/journey/payment.tsx', 'utf8');
  assert.match(ui, /https:\/\/js\.stripe\.com\/v3\//);
  assert.doesNotMatch(ui, /card(Number|_number)|cvc/i);
});

test('release: only after the job is completed AND the customer confirmed; once; technician share only', async () => {
  const store = memoryStore(), stripe = fakeStripe();
  await start(store, stripe);
  const p = store.state.payments[0];
  assert.equal(p.technician_cents, 17000, 'technician share stored at checkout (85%)');
  assert.equal(await releasePayment({ store, stripe, journeyId: J }), 'nothing_held', 'nothing to release before payment');
  Object.assign(p, { status: 'paid', paid_at: 'now', stripe_payment_intent_id: 'pi_test_123456' });

  store.state.journey.state = 'completed';
  store.state.journey.completion_review_state = 'awaiting_review';
  assert.equal(await releasePayment({ store, stripe, journeyId: J }), 'awaiting_customer_review', 'technician marking it done is not enough');
  store.state.journey.completion_review_state = 'issue_reported';
  assert.equal(await releasePayment({ store, stripe, journeyId: J }), 'awaiting_customer_review', 'a reported issue keeps the money held');
  assert.equal(stripe.calls.filter(c => c[0] === 'transfer').length, 0);

  store.state.journey.completion_review_state = 'confirmed';
  assert.equal(await releasePayment({ store, stripe, journeyId: J }), 'released');
  const [, transfer, key] = stripe.calls.find(c => c[0] === 'transfer');
  assert.deepEqual([transfer.amountCents, transfer.destination, transfer.sourceCharge, key], [17000, 'acct_1234567', 'ch_test_123456', `skycar-release-${p.id}`]);
  assert.deepEqual([p.status, p.stripe_transfer_id], ['released', 'tr_test_123456']);
  assert.equal(await releasePayment({ store, stripe, journeyId: J }), 'already_released');
  assert.equal(stripe.calls.filter(c => c[0] === 'transfer').length, 1, 'never paid twice');
  assert.equal((await paymentStatus({ store, journeyId: J, config })).status, 'released');
});

test('fee built into the quote: technician gets their full price, customer pays exactly the quoted total', async () => {
  const { customerTotalCents, technicianShareCents } = await import('../../src/domain/care/service-fee.mjs');
  assert.equal(customerTotalCents(20000, 1500), 23000, '$200 technician price -> $230 customer quote');
  assert.equal(technicianShareCents(23000, 1500), 20000);
  for (let cents = 1; cents <= 200000; cents += 997) {
    assert.equal(technicianShareCents(customerTotalCents(cents, 1500), 1500), cents, `round trip ${cents}`);
  }
  assert.deepEqual(priceFor(23000, { feeBps: 1500, mode: 'included' }), { amountCents: 23000, platformFeeCents: 3000, technicianCents: 20000, serviceFeeCents: 0 });
  const store = memoryStore(), stripe = fakeStripe();
  store.state.journey.quote = { id: Q, total_price_cents: 23000 };
  await startCheckout({ store, stripe, journeyId: J, config: { feeBps: 1500, mode: 'included' }, returnUrl: 'https://skycar.au/r', now: 1_800_000_000_000 });
  const row = store.state.payments[0];
  assert.deepEqual([row.amount_cents, row.technician_cents, row.platform_fee_cents], [23000, 20000, 3000], 'no extra charge at payment time');
  assert.deepEqual(await paymentStatus({ store: memoryStore({ journey: { ...store.state.journey } }), journeyId: J, config: { feeBps: 1500, mode: 'included' } }), { status: 'due', amount_cents: 23000, service_fee_cents: 0 }, 'no separate fee line shown');
  assert.match(readFileSync('src/server/payments/config.ts', 'utf8'), /: 'included'/, 'included is the default');
  const form = readFileSync('src/features/technician/inbox.tsx', 'utf8');
  assert.match(form, /Your price, what you receive/);
  assert.match(form, /feeIncluded\?customerTotalCents\(quotePriceCents/);
});
