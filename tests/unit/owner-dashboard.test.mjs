import test from 'node:test';
import assert from 'node:assert/strict';
import { createDashboardHandler, dashboardFault } from '../../src/server/operations/dashboard-http.mjs';
import { readDashboard } from '../../src/domain/operations/dashboard.mjs';

const figures = {
  period: 'month', generated_at: '2027-01-11T02:00:00Z',
  money: { customers_paid_cents: 25300, payments: 1, refunded_cents: 0, refunds: 0, technicians_paid_cents: 22000, jobs_paid_out: 1, kept_cents: 3300, gst_cents: 300, held_now_cents: 0, vouchers_sold_cents: 0, extras_paid_cents: 0, vouchers_unused_cents: 0 },
  months: [{ month: '2027-01', cents: 25300 }],
  bookings: { requests: 1, confirmed: 1, finished: 1, cancelled: 0 },
  now: { waiting_for_quotes: 0, customer_choosing: 0, to_confirm: 0, booked: 0, under_way: 0, cancellations: 0 },
  waiting: { payouts: 0, refunds: 0, voucher_refunds: 0, extras_to_refund: 0, applications: 0, memberships: 0 },
  technicians: [{ name: 'Synthetic', jobs: 1, value_cents: 25300, rating: null, ratings: 0, problems: 0 }],
  complaints: { reported: 0, low_ratings: 0, rating: null, ratings: 0, with_support: 0, being_fixed: 0, open: [] },
};
const quiet = { logger: { info() {}, error() {} } };
const get = (handler, query = '') => handler(new Request(`https://skycar.test/api${query}`));

test('figures that do not add up are refused, and a loss is allowed', () => {
  assert.equal(readDashboard(figures).practice, true, 'practice unless the server says otherwise');
  assert.equal(readDashboard({ ...figures, money: { ...figures.money, kept_cents: -200 } }).money.kept_cents, -200);
  for (const bad of [null, { ...figures, period: 'year' }, { ...figures, months: null }, { ...figures, money: { ...figures.money, refunded_cents: -1 } },
    { ...figures, money: { ...figures.money, kept_cents: null } }, { ...figures, technicians: [{ name: 'x' }] }, { ...figures, complaints: undefined },
    { ...figures, complaints: { ...figures.complaints, open: [{}] } }]) assert.throws(() => readDashboard(bad));
});

test('staff choose a period; anyone else is refused and nothing is cached', async () => {
  const asked = [];
  const handler = createDashboardHandler({ read: async period => { asked.push(period); return figures; }, practice: () => false }, quiet);
  const response = await get(handler);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal((await response.json()).data.practice, false);
  await get(handler, '?period=last_month');
  assert.equal((await get(handler, '?period=forever')).status, 400);
  assert.deepEqual(asked, ['month', 'last_month']);
  for (const [code, status] of [['UNAUTHENTICATED', 401], ['FORBIDDEN', 403], ['anything else', 503]]) {
    const refused = await get(createDashboardHandler({ read: async () => { throw dashboardFault(code); }, practice: () => true }, quiet));
    assert.equal(refused.status, status);
    assert.equal((await refused.json()).data, undefined);
  }
  assert.equal((await get(createDashboardHandler({ read: async () => ({}), practice: () => true }, quiet))).status, 503);
});
