import test from 'node:test';
import assert from 'node:assert/strict';
import { payLaterExcluded, payLaterOffered, payLaterRules, payLaterUsed } from '../../src/domain/care/pay-later.mjs';
import { careCheckoutParams, stripeForm } from '../../src/server/payments/stripe-core.mjs';
import { voucherCheckoutParams } from '../../src/server/vouchers/voucher-core.mjs';
import { invoiceView } from '../../src/domain/care/invoice.mjs';

const practice = { PAY_LATER: 'practice', STRIPE_SECRET_KEY: 'sk_test_abcdefghijkl' };
const all = ['afterpay_clearpay', 'klarna', 'zip'];
const now = Date.parse('2027-02-16T00:00:00Z'), days = count => new Date(now + count * 86400000).toISOString();

test('off until switched on, and practice never works with real payments', () => {
  assert.equal(payLaterRules({ STRIPE_SECRET_KEY: 'sk_test_abcdefghijkl' }), null);
  assert.equal(payLaterRules({ ...practice, STRIPE_SECRET_KEY: 'sk_live_abcdefghijkl' }), null);
  assert.equal(payLaterRules({ PAY_LATER: 'yes', STRIPE_SECRET_KEY: 'sk_live_abcdefghijkl' }), null);
  assert.deepEqual(payLaterRules(practice), { from_cents: 100000 });
  assert.deepEqual(payLaterRules({ PAY_LATER: 'on', PAY_LATER_FROM: '750' }), { from_cents: 75000 });
  for (const PAY_LATER_FROM of ['0', '$750', '7.5', 'lots']) assert.equal(payLaterRules({ ...practice, PAY_LATER_FROM }), null, PAY_LATER_FROM);
});

test('only bigger jobs that are booked soon enough', () => {
  const offered = (cents, endsAt) => payLaterOffered(practice, { cents, endsAt }, now);
  assert.equal(offered(100000, days(3)), true);
  assert.equal(offered(99999, days(3)), false);
  assert.equal(offered(100000, days(45)), true);
  assert.equal(offered(100000, days(46)), false, 'Zip wants the work done within 60 days');
  for (const missing of [null, undefined, 'x']) assert.equal(offered(100000, missing), false);
  assert.equal(payLaterOffered({}, { cents: 100000, endsAt: days(3) }, now), false);
});

test('a checkout leaves out every pay-later service it must not show', () => {
  assert.equal(payLaterExcluded({ STRIPE_SECRET_KEY: 'sk_test_abcdefghijkl' }), undefined, 'the practice checkout stays as it was');
  assert.deepEqual(payLaterExcluded({ STRIPE_SECRET_KEY: 'sk_live_abcdefghijkl' }), all, 'real payments never offer it by accident');
  assert.deepEqual(payLaterExcluded(practice), all);
  assert.deepEqual(payLaterExcluded({ ...practice, PAY_LATER_FROM: 'typo' }), all);
  assert.deepEqual(payLaterExcluded(practice, true), ['afterpay_clearpay', 'klarna']);
  const care = { paymentId: 'p', journeyId: 'j', amountCents: 100000, description: 'Repair', returnUrl: 'https://skycar.example' };
  const voucher = { voucherId: 'v', amountCents: 100000, returnUrl: 'https://skycar.example', buyerEmail: 'a@example.test' };
  for (const [build, input] of [[careCheckoutParams, care], [voucherCheckoutParams, voucher]]) {
    assert.doesNotMatch(stripeForm(build({ ...input, excludedMethods: undefined })), /excluded|payment_method/);
    assert.match(decodeURIComponent(stripeForm(build({ ...input, excludedMethods: all }))), /excluded_payment_method_types\[0\]=afterpay_clearpay&excluded_payment_method_types\[1\]=klarna&excluded_payment_method_types\[2\]=zip/);
  }
});

test('Zip and its fee are read from the payment; cards are not pay-later', () => {
  const intent = (type, balance_transaction) => ({ latest_charge: { payment_method_details: { type }, balance_transaction } });
  assert.deepEqual(payLaterUsed(intent('zip', { fee: 5520 })), { method: 'zip', fee_cents: 5520 });
  assert.deepEqual(payLaterUsed(intent('zip', null)), { method: 'zip', fee_cents: null });
  for (const other of [intent('card', { fee: 1680 }), { latest_charge: 'ch_1' }, { latest_charge: null }, null]) assert.equal(payLaterUsed(other), null);
});

test('the invoice says how the job was paid', () => {
  const paid = (extra, lines = [100000]) => {
    const total = lines.reduce((sum, cents) => sum + cents, 0);
    return invoiceView({ number: 1001, kind: 'invoice', issued_at: days(0), journey_id: 'j', document: { seller: 'Example', abn: '1', gst: false, gst_cents: null, service: 'repair', lines: lines.map(amount_cents => ({ source: 'booking', description: 'Repaint', amount_cents })), discount_cents: 0, total_cents: total, voucher_cents: 0, card_cents: total, ...extra } }).totals.map(([label]) => label);
  };
  assert.ok(paid({}).includes('Paid by card'));
  assert.ok(paid({ paid_with: 'zip' }).includes('Paid with Zip'));
  assert.ok(paid({ paid_with: 'zip' }, [100000, 20000]).includes('Paid with Zip and by card'));
});
