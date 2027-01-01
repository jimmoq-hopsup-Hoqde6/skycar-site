import test from 'node:test';
import assert from 'node:assert/strict';
import { payOverview, readTechnicianPay, thisWeek } from '../../src/domain/technician/pay.mjs';
import { createPayHandler } from '../../src/server/technician/pay-http.mjs';

const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', id = n => `dddddddd-dddd-4ddd-8ddd-${String(n).padStart(12, '0')}`;
const job = (n, starts_at, pay_cents, paid, kind = 'booked') => ({ id: id(n), kind, vehicle: 'Mazda CX-5', place: kind === 'done' ? null : 'Norwood', starts_at, pay_cents, paid });
const pay = (...jobs) => ({ gst: true, ready: true, reserve_percent: null, jobs });
// Adelaide is 10.5 hours ahead in January: the week is Monday 11 to Sunday 17 January 2027.
const now = Date.parse('2027-01-13T00:00:00Z');

test('an unverified answer about pay is never shown', () => {
  const good = pay(job(1, '2027-01-12T00:00:00Z', 95000, 'held'));
  assert.equal(readTechnicianPay(good), good);
  for (const bad of [null, {}, { ...good, gst: 'yes' }, { ...good, extra: 1 }, { ...good, jobs: [good.jobs[0], good.jobs[0]] },
    ...[{ paid: 'maybe' }, { pay_cents: 10.5 }, { pay_cents: -1 }, { kind: 'offered' }, { starts_at: 'soon' }, { id: 'x' }, { vehicle: '' }, { customer: 'Sam' }].map(change => pay({ ...good.jobs[0], ...change }))]) assert.throws(() => readTechnicianPay(bad), JSON.stringify(bad));
});

test('an unpaid booking is listed but never counted as money on its way', () => {
  const view = payOverview(pay(job(1, '2027-01-14T00:00:00Z', 65000, 'waiting'), job(2, '2027-01-13T00:00:00Z', 95000, 'held'), job(3, '2027-01-11T00:00:00Z', 48000, 'sent', 'done'), job(4, '2027-01-12T00:00:00Z', 30000, 'held', 'done'), job(5, '2027-01-12T05:00:00Z', 39000, 'sent', 'done')));
  assert.equal(view.held_cents, 125000); assert.equal(view.held, 2);
  assert.deepEqual(view.coming.map(item => item.id), [id(4), id(2), id(1)], 'soonest first');
  assert.deepEqual(view.sent.map(item => item.id), [id(5), id(3)], 'newest first');
});

test('this week is Monday to Sunday in Adelaide', () => {
  const week = thisWeek(pay(
    job(1, '2027-01-10T13:00:00Z', 1, 'sent', 'done'), // Sunday 11:30 pm
    job(2, '2027-01-10T14:00:00Z', 10000, 'sent', 'done'), // Monday 12:30 am
    job(3, '2027-01-17T13:00:00Z', 20000, 'waiting'), // Sunday 11:30 pm
    job(4, '2027-01-17T14:00:00Z', 1, 'held')), now); // Monday 12:30 am
  assert.deepEqual(week, { jobs: 2, cents: 30000, unpaid_cents: 20000 });
  assert.deepEqual(thisWeek(pay(), now), { jobs: 0, cents: 0, unpaid_cents: 0 });
});

test('the pay answer names its account, is never stored, and hides what it can’t verify', async () => {
  const ask = data => createPayHandler(async () => ({ account, data }), { logger: { info() {}, error() {} } })(new Request('https://app.example/api/v1/technician/pay'));
  const good = pay(job(1, '2027-01-12T00:00:00Z', 95000, 'held')), response = await ask(good);
  assert.equal(response.status, 200); assert.equal(response.headers.get('X-Skycar-Account'), account); assert.equal(response.headers.get('Vary'), 'Cookie'); assert.match(response.headers.get('Cache-Control'), /no-store/);
  assert.deepEqual((await response.json()).data, good);
  const wrong = await ask({ ...good, jobs: [{ ...good.jobs[0], customer: 'Sam Example' }] });
  assert.equal(wrong.status, 503); assert.doesNotMatch(await wrong.text(), /Sam/);
});
