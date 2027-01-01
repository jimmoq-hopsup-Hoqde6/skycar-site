import test from 'node:test';
import assert from 'node:assert/strict';
import { isPayerToken, payerLink, payerLinksOn, payerName, readPayer, readPayerView, startName } from '../../src/domain/care/payer-link.mjs';
import { findReplies, readReplies, replyNote } from '../../src/domain/care/replies.mjs';

const token = 'a'.repeat(64);

test('payment links are off until switched on, and real ones need emails', () => {
  const live = { PAYER_LINKS: 'on', NOTIFICATIONS_EMAIL: 'on', RESEND_API_KEY: 'x', SKYCAR_PUBLIC_URL: 'https://skycar.au' };
  assert.equal(payerLinksOn({}), false); assert.equal(payerLinksOn({ PAYER_LINKS: 'true' }), false);
  assert.equal(payerLinksOn({ PAYER_LINKS: 'practice', STRIPE_SECRET_KEY: 'sk_test_x' }), true);
  assert.equal(payerLinksOn({ PAYER_LINKS: 'practice', STRIPE_SECRET_KEY: 'sk_live_x' }), false);
  assert.equal(payerLinksOn(live), true); assert.equal(payerLinksOn({ ...live, NOTIFICATIONS_EMAIL: '' }), false);
});

test('names are tidied and links keep the token out of the request', () => {
  assert.equal(payerName('  the other\n driver '), 'the other driver'); assert.equal(startName('the other driver'), 'The other driver');
  for (const bad of ['', '   ', 'x'.repeat(41), 7, null]) assert.equal(payerName(bad), null);
  assert.equal(isPayerToken(token), true); assert.equal(isPayerToken(token.toUpperCase()), false);
  const url = new URL(payerLink('https://skycar.au', token)); assert.equal(url.pathname, '/pay'); assert.equal(url.search, ''); assert.equal(url.hash, `#${token}`);
});

test('only known fields reach the two pages, and unreadable answers never look payable', () => {
  const payer = { name: 'Dad', token, expires_at: '2027-01-03T00:00:00Z', opened: false, status: 'waiting' };
  assert.deepEqual(readPayer({ ...payer, more: 1 }), payer); assert.equal(readPayer({ ...payer, token: null }).token, null);
  for (const change of [{ status: 'odd' }, { token: 'x' }, { name: '' }, { expires_at: 'soon' }]) assert.equal(readPayer({ ...payer, ...change }), null);
  const view = { status: 'ready', customer: 'Anna', service: 'repair', vehicle: 'Mazda 3', amount_cents: 50600, work: 'Door', technician: 'Paint Studio', starts_at: '2027-01-05T00:00:00Z', ends_at: '2027-01-05T03:00:00Z', expires_at: '2027-01-03T00:00:00Z' };
  assert.deepEqual(readPayerView({ ...view, phone: '0400' }), view);
  assert.deepEqual(readPayerView({ ...view, status: 'closed' }), { status: 'closed', customer: 'Anna', service: 'repair', vehicle: 'Mazda 3' });
  for (const change of [{ status: 'odd' }, { amount_cents: 0 }, { amount_cents: '506' }, { work: '' }]) assert.throws(() => readPayerView({ ...view, ...change }));
});

test('a payment by someone else is news for the customer, on any page', () => {
  const job = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now = Date.parse('2027-01-02T00:00:00Z'), ago = hours => new Date(now - hours * 3600000).toISOString();
  const find = (state, hours) => findReplies({ jobs: [{ id: job, created_at: ago(50) }], journeys: [{ id: job, state, expert_id: null, starts_at: null, updated_at: ago(40) }], quotes: [], messages: [], read: [], times: [], names: {}, paid: [{ id: 'p1', journey_id: job, payer_name: 'Dad', paid_at: ago(hours) }] }, now);
  const found = readReplies({ signed_in: false, ...find('scheduled', 1) });
  assert.deepEqual(replyNote(found.replies[0]), { title: 'Dad paid for your booking', action: 'See your booking', place: '', href: `/care/journey/${job}` });
  assert.equal(find('cancelled', 1).replies.length, 0); assert.equal(find('scheduled', 24 * 8).replies.length, 0);
});
