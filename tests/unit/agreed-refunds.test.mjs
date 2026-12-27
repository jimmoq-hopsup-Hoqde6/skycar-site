import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgreedRefunds } from '../../src/server/care/agreed-refunds.mjs';

// A small stand-in for the database and Stripe: each job has money for the booking and for extra work.
function setup(jobs, { refuse = [] } = {}) {
  const calls = [], alerts = [];
  const pay = (job, part) => {
    calls.push(`${job.journey_id}:${part}`);
    if (refuse.includes(part)) throw new Error('REFUND_FAILED');
    if (jobs[job.journey_id][part] === 'held') jobs[job.journey_id][part] = 'refunding';
  };
  const row = id => ({ offer_id: `offer-${id}`, journey_id: id, booking_status: jobs[id].booking, unsent: Object.values(jobs[id]).includes('held') });
  const due = async (limit, id) => Object.keys(jobs).filter(key => (!id || key === id) && Object.values(jobs[key]).some(status => ['held', 'refunding'].includes(status))).slice(0, limit).map(row);
  return { calls, alerts, deps: { due, refundBooking: async job => pay(job, 'booking'), refundExtras: async job => pay(job, 'extra'), alert: job => alerts.push(job.offer_id) } };
}

test('an agreed job gets its booking and extra work refunded at once, and only that job', async () => {
  const jobs = { a: { booking: 'held', extra: 'held' }, b: { booking: 'held', extra: 'none' } }, { deps, calls, alerts } = setup(jobs);
  assert.deepEqual(await runAgreedRefunds(deps, 1, 'a'), { tried: 1, waiting: 0 });
  assert.deepEqual(calls, ['a:booking', 'a:extra']); assert.deepEqual(alerts, []);
  assert.equal(jobs.b.booking, 'held');
});

test('a refused refund tells staff, is tried again, and never holds up the other refund', async t => {
  t.mock.method(console, 'error', () => {});
  const jobs = { a: { booking: 'held', extra: 'held' } }, refused = setup(jobs, { refuse: ['booking'] });
  assert.deepEqual(await runAgreedRefunds(refused.deps, 25), { tried: 1, waiting: 1 });
  assert.equal(jobs.a.extra, 'refunding'); assert.deepEqual(refused.alerts, ['offer-a']);
  const again = setup(jobs);
  assert.deepEqual(await runAgreedRefunds(again.deps, 25), { tried: 1, waiting: 0 });
  assert.equal(jobs.a.booking, 'refunding');
});

test('a booking that is already refunded isn’t sent again', async () => {
  const { deps, calls } = setup({ a: { booking: 'refunded', extra: 'held' }, b: { booking: 'refunded', extra: 'refunded' } });
  await runAgreedRefunds(deps, 25);
  assert.deepEqual(calls, ['a:extra']);
});
