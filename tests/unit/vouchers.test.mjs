import test from 'node:test';
import assert from 'node:assert/strict';
import { CODE_ALPHABET, displayCode, lastDay, normalizeCode, readStaffVouchers, readVoucher, readVoucherOrder, voucherMoney, voucherState } from '../../src/domain/vouchers/voucher.mjs';
import { newVoucherSecrets, paidVoucherCheckout, refundTotals, runVoucherRefund, voucherCheckoutParams } from '../../src/server/vouchers/voucher-core.mjs';
import { dispatchVoucherEmails, renderVoucherEmail } from '../../src/server/vouchers/voucher-emails.mjs';
import { createVoucherHandlers, voucherFault } from '../../src/server/vouchers/voucher-http.mjs';
import { handleStripeWebhook } from '../../src/server/payments/stripe-webhook.mjs';
import { createHmac } from 'node:crypto';

const id = '11111111-1111-4111-8111-111111111111', token = 'a'.repeat(64), code = '23456789ABCD';
const order = { amount_cents: 10000, recipient_name: ' Sam  Lee ', buyer_name: 'Alex', buyer_email: 'Alex@Example.test', message: 'Happy birthday!\r\nEnjoy.' };
const voucher = { status: 'paid', code, amount_cents: 10000, balance_cents: 10000, expires_at: '2029-12-23T13:30:00.000Z', recipient_name: 'Sam', buyer_name: 'Alex', message: null };

test('codes are random, easy to copy, and read back however they are typed', () => {
  const made = newVoucherSecrets();
  assert.match(made.token, /^[0-9a-f]{64}$/);
  assert.equal(normalizeCode(displayCode(made.code)), made.code);
  assert.doesNotMatch(CODE_ALPHABET, /[01OILU]/);
  assert.equal(displayCode(code), 'SKY-2345-6789-ABCD');
  for (const typed of ['sky-2345-6789-abcd', ' 2345 6789 ABCD ', 'SKY–2345–6789–ABCD', code]) assert.equal(normalizeCode(typed), code);
  for (const typed of ['', 'SKY-2345-6789', '0345-6789-ABCD', code + 'X', null, 'x'.repeat(100)]) assert.equal(normalizeCode(typed), null);
});

test('an order is checked and tidied', () => {
  assert.deepEqual(readVoucherOrder(order, { emailOn: false }).order, { amount_cents: 10000, recipient_name: 'Sam Lee', buyer_name: 'Alex', buyer_email: 'alex@example.test', recipient_email: null, message: 'Happy birthday!\nEnjoy.' });
  for (const amount_cents of [1900, 100100, 5050, '5000', NaN, null]) assert.ok(readVoucherOrder({ ...order, amount_cents }, { emailOn: false }).fieldErrors.amount, String(amount_cents));
  for (const [change, field] of [[{ recipient_name: ' ' }, 'recipientName'], [{ buyer_name: 'x'.repeat(61) }, 'buyerName'], [{ buyer_email: 'nope' }, 'buyerEmail'], [{ message: 'x'.repeat(301) }, 'message'],
    [{ message: 'win at evil.com now' }, 'message'], [{ buyer_name: 'www.evil.test' }, 'buyerName'], [{ recipient_email: 'sam@example.test' }, 'recipientEmail']]) {
    assert.deepEqual(Object.keys(readVoucherOrder({ ...order, ...change }, { emailOn: false }).fieldErrors), [field]);
  }
  assert.equal(readVoucherOrder({ ...order, recipient_email: 'sam@example.test' }, { emailOn: true }).order.recipient_email, 'sam@example.test');
  assert.deepEqual(readVoucherOrder(null, { emailOn: true }).order, undefined);
});

test('the last day, the value and what a voucher can do now', () => {
  assert.equal(lastDay(voucher.expires_at), '23 December 2029');
  assert.equal(voucherMoney(10000), '$100');
  assert.equal(voucherMoney(4950), '$49.50');
  const now = Date.parse('2027-01-01');
  assert.equal(voucherState(voucher, now), 'ready');
  assert.equal(voucherState({ ...voucher, balance_cents: 0 }, now), 'used');
  assert.equal(voucherState(voucher, Date.parse(voucher.expires_at)), 'expired');
  assert.equal(voucherState({ ...voucher, status: 'refunding' }, now), 'refunded');
  assert.throws(() => readVoucher({ ...voucher, status: 'awaiting_payment' }));
  assert.throws(() => readStaffVouchers([voucher]));
});

const paidSession = { object: 'checkout.session', id: 'cs_test_1', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_1', amount_total: 10000, currency: 'aud', livemode: false, metadata: { skycar_voucher_id: id } };
test('a paid voucher checkout is told apart from a booking', async () => {
  assert.deepEqual(paidVoucherCheckout(paidSession), { voucherId: id, sessionId: 'cs_test_1', paymentIntentId: 'pi_1', amountCents: 10000, currency: 'aud' });
  for (const change of [{ payment_status: 'unpaid' }, { metadata: { skycar_payment_id: id } }, { payment_intent: null }, { mode: 'setup' }]) assert.equal(paidVoucherCheckout({ ...paidSession, ...change }), null);
  assert.equal(voucherCheckoutParams({ voucherId: id, amountCents: 10000, returnUrl: 'https://x', buyerEmail: 'a@b.test' }).metadata.skycar_voucher_id, id);

  const deliver = async (object, handlers) => {
    const raw = JSON.stringify({ type: 'checkout.session.completed', livemode: false, data: { object } }), t = Math.floor(Date.now() / 1000), secret = 'whsec_syntheticonly1';
    return handleStripeWebhook({ raw, signature: `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`, source: 'platform', secret, expectLive: false, handlers });
  };
  const calls = [], handlers = { checkoutPaid: async paid => calls.push(['booking', paid.paymentId]), voucherPaid: async paid => calls.push(['voucher', paid.voucherId]) };
  assert.equal(await deliver(paidSession, handlers), 200);
  assert.equal(await deliver({ ...paidSession, metadata: { skycar_payment_id: id, skycar_journey_id: id } }, handlers), 200);
  assert.equal(await deliver({ ...paidSession, livemode: true }, handlers), 200);
  assert.deepEqual(calls, [['voucher', id], ['booking', id]]);
});

test('a voucher refund settles from Stripe’s list, is never sent twice, and only fails when Stripe says so', async () => {
  const refused = Object.assign(new Error(), { status: 400 });
  const run = async ({ list = [], create, status = 'refunding', listFails = false }) => {
    const refunds = [...list], calls = [];
    const result = await runVoucherRefund({
      begin: async () => ({ payment_intent: 'pi_1', status }),
      listRefunds: async () => { if (listFails) throw new Error('down'); return refunds; },
      createRefund: async () => { calls.push('create'); await create?.(refunds); },
      sync: async (_intent, totals, notCreated) => (totals.pending ? 'refunding' : totals.succeeded ? 'refunded' : notCreated || totals.failed ? 'paid' : 'refunding'),
      isDefinitiveFailure: error => error.status === 400,
    });
    return [result, calls.length];
  };
  const add = status => refunds => { refunds.push({ status, amount: 10000 }); };
  assert.deepEqual(await run({ create: add('succeeded') }), ['refunded', 1]);
  assert.deepEqual(await run({ create: add('pending') }), ['refunding', 1]);
  assert.deepEqual(await run({ list: [{ status: 'succeeded', amount: 10000 }] }), ['refunded', 0]);
  assert.deepEqual(await run({ create: () => { throw refused; } }), ['paid', 1]);
  assert.deepEqual(await run({ create: () => { throw new Error('timeout'); } }), ['refunding', 1]);
  assert.deepEqual(await run({ create: refunds => { add('succeeded')(refunds); throw new Error('timeout'); } }), ['refunded', 1]);
  assert.deepEqual(await run({ listFails: true }), ['refunding', 0]);
  assert.deepEqual(await run({ status: 'refunded' }), ['refunded', 0]);
  assert.throws(() => refundTotals([{ status: 'odd', amount: 1 }]));
});

const email = { ...voucher, email_id: 'e1', kind: 'recipient', to: 'sam@example.test', view_token: token, recipient_email: 'sam@example.test', message: '<b>Hi</b>', buyer_name: 'Alex <x>' };
test('voucher emails show the code, value and last day, and escape what people typed', () => {
  const sent = renderVoucherEmail(email, { baseUrl: 'https://skycar.au' });
  assert.equal(sent.subject, 'Alex <x> sent you a $100 Skycar voucher');
  for (const part of ['SKY-2345-6789-ABCD', '$100', '23 December 2029', `https://skycar.au/vouchers/view#${token}`]) { assert.ok(sent.text.includes(part), part); assert.ok(sent.html.includes(part), part); }
  assert.ok(sent.html.includes('&lt;b&gt;Hi&lt;/b&gt;') && !sent.html.includes('<b>Hi'));
  const copy = renderVoucherEmail({ ...email, kind: 'buyer', buyer_name: 'Alex', recipient_email: null }, { baseUrl: 'https://skycar.au' });
  assert.equal(copy.subject, 'Your $100 gift voucher is ready');
  assert.match(copy.text, /forward this email to Sam/);
  assert.throws(() => renderVoucherEmail(email, { baseUrl: 'http://skycar.au' }));
});

test('one bad voucher email never stops the rest', async () => {
  const finished = [], sent = [];
  const summary = await dispatchVoucherEmails({ baseUrl: 'https://skycar.au', claim: async () => [{ ...email, kind: 'odd', email_id: 'bad' }, email],
    send: async message => { sent.push(message); return { outcome: 'sent' }; }, finish: async (...args) => finished.push(args) });
  assert.deepEqual(summary, { claimed: 2, sent: 1 });
  assert.deepEqual(finished, [['bad', 'failed', 'RENDER_FAILED'], ['e1', 'sent', null]]);
  assert.equal(sent[0].idempotencyKey, 'skycar-voucher-email-e1');
});

test('the voucher API is closed until switched on, and gives nothing away', async () => {
  let open = false;
  const calls = [];
  const api = createVoucherHandlers({ onSale: () => open, emailOn: () => false,
    start: async value => { calls.push(value); return 'secret_1'; }, confirmReturn: async session => ({ status: 'paid', token, session }),
    view: async given => (given === token ? voucher : null), list: async search => { if (search === 'x') throw voucherFault('FORBIDDEN'); return []; },
    refund: async (target, reason) => { calls.push([target, reason]); if (reason === 'broken reason') throw new Error('private detail'); return 'refunded'; },
  }, { logger: { info() {}, error() {} } });
  const request = (body, query = '', headers = {}) => new Request(`https://skycar.example/api/v1/vouchers${query}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://skycar.example', ...headers }, body: JSON.stringify(body) });
  const read = async response => [response.status, await response.json()];
  assert.equal((await api.start(request(order))).status, 403);
  open = true;
  assert.equal((await api.start(request(order, '', { Origin: 'https://evil.example' }))).status, 403);
  assert.equal((await api.start(request({ ...order, balance: 1 }))).status, 400);
  assert.ok((await read(await api.start(request({ ...order, amount_cents: 1 }))))[1].error.fieldErrors.amount);
  assert.equal((await read(await api.start(request(order))))[1].data.client_secret, 'secret_1');
  assert.equal((await api.confirm(request(undefined, '?session=nope'))).status, 400);
  assert.equal((await read(await api.confirm(request(undefined, '?session=cs_test_1'))))[1].data.token, token);
  assert.equal((await read(await api.view(request({ token }))))[1].data.code, code);
  for (const wrong of ['b'.repeat(64), 'short', null]) assert.equal((await api.view(request({ token: wrong }))).status, 404);
  assert.equal((await api.list(request(undefined, '?search=x'))).status, 403);
  assert.equal((await read(await api.refund(request({ id, reason: 'Changed their mind' }))))[1].data.status, 'refunded');
  assert.equal((await api.refund(request({ id: 'x' }))).status, 400);
  const [status, body] = await read(await api.refund(request({ id, reason: 'broken reason' })));
  assert.equal(status, 503);
  assert.ok(!JSON.stringify(body).includes('private'));
  assert.equal(calls.length, 3);
});
