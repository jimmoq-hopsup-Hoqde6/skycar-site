import test from 'node:test';
import assert from 'node:assert/strict';
import { adelaideInstant, adelaideWall, freeStarts, jobMinutes, readTimeCommand, readTimeView, slot } from '../../src/domain/care/agree-time.mjs';
import { needsWords, priceReason, quickRequest, readQuickRequests, workSummary } from '../../src/domain/technician/quick-quote.mjs';
import { PRICE_REASONS } from '../../src/domain/quoting/job-estimate.mjs';

// One-tap prices, and the day and time the two agree on afterwards (D-034).
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const line = label => ({ label, low_cents: 50000, high_cents: 60000, note: null });
const estimate = { status: 'estimated', source: 'service', low_cents: 50000, high_cents: 60000, lines: [line('Front bumper')] };

test('the work is written from the selected damage, or from what the customer asked for', () => {
  assert.equal(workSummary('My words', { ...estimate, lines: [line('Front bumper'), line('Left guard')] }), 'Repair: Front bumper, Left guard.');
  assert.equal(workSummary('Scratch on the door', null), 'Work as requested: Scratch on the door');
  assert.equal(workSummary('x'.repeat(4000), null).length, 2000);
});

test('a listed reason is enough, unless the price is far above the estimate or the reason is something else', () => {
  assert.equal(needsWords('more_damage', estimate, 70000), false);
  assert.equal(needsWords('more_damage', estimate, 76000), true); assert.equal(needsWords('other', estimate, 61000), true);
  assert.deepEqual(priceReason('', ''), {});
  assert.deepEqual(priceReason('more_damage', ''), { estimate_reason: PRICE_REASONS.more_damage, estimate_reason_code: 'more_damage' });
  assert.equal(priceReason('other', ' Hail damage on the roof ').estimate_reason, 'Hail damage on the roof');
});

test('a request card has the estimate, the work and only the price that was sent', () => {
  const job = { id, description: 'Scratch on the bumper' };
  const fresh = quickRequest(job, estimate, undefined);
  assert.deepEqual(fresh, { id, estimate, scope: 'Repair: Front bumper.', quote: null });
  const sent = quickRequest(job, null, { scope_summary: 'Repaint the whole bumper', technician_price_cents: 65000, expires_at: '2027-01-20T00:00:00Z' });
  assert.deepEqual(sent, { id, estimate: null, scope: 'Repaint the whole bumper', quote: { price_cents: 65000, expires_at: '2027-01-20T00:00:00Z' } });
  assert.equal(readQuickRequests([sent], [id]).length, 1);
  for (const wrong of [[sent, sent], [{ ...sent, id: other }], [{ ...sent, phone: '0400000000' }], [{ ...sent, scope: 'short' }], [{ ...sent, estimate: {} }], [{ ...sent, quote: { ...sent.quote, price_cents: 0 } }], [{ ...sent, quote: { price_cents: 1 } }], null])
    assert.throws(() => readQuickRequests(wrong, [id]));
});

test('job lengths follow the number of damaged areas', () => {
  assert.equal(jobMinutes('cleaning', null), 120); assert.equal(jobMinutes('repair', null), 180); assert.equal(jobMinutes('repair', estimate), 180);
  assert.equal(jobMinutes('repair', { lines: Array(3).fill(line('x')) }), 300); assert.equal(jobMinutes('repair', { lines: Array(20).fill(line('x')) }), 480);
});

test('times are Adelaide times, also around the clock changes', () => {
  assert.equal(new Date(adelaideInstant('2027-01-12', '09:00')).toISOString(), '2027-01-11T22:30:00.000Z');
  assert.equal(new Date(adelaideInstant('2027-07-12', '09:00')).toISOString(), '2027-07-11T23:30:00.000Z');
  assert.equal(new Date(adelaideInstant('2027-01-12', '24:00')).toISOString(), '2027-01-12T13:30:00.000Z');
  assert.equal(adelaideInstant('2027-10-03', '02:30'), null, 'the clocks skip it');
  assert.equal(adelaideInstant('', '09:00'), null);
});

test('free starts fit the job, the calendar and a normal working day', () => {
  const now = Date.parse('2027-01-11T22:30:00Z'); // Tuesday 9 am
  const day = (date, open, jobs = []) => ({ date, works: true, open: open.map(([starts, ends]) => ({ starts, ends })), blocks: [], jobs: jobs.map(([starts, ends]) => ({ id, kind: 'booked', starts, ends })) });
  const calendar = { today: '2027-01-12', published: true, days: [
    day('2027-01-12', [['08:00', '17:00']], [['12:30', '13:15']]), // noon at the earliest, then a job until 1:15 pm
    day('2027-01-13', [['08:00', '10:00']]), // too short
    day('2027-01-14', [['08:00', '10:00'], ['11:00', '14:40']]),
    day('2027-01-15', []), day('2027-01-16', [['06:00', '22:00']], [['10:00', '15:00']]), // never 6 am or the evening
    day('2027-01-17', [['06:00', '09:30']]), // only works early
  ] };
  const starts = options => Object.fromEntries(freeStarts(calendar, { minutes: 180, now, lastDay: '2030-01-01', ...options }).map(item => [item.date.slice(8), item.starts.map(at => adelaideWall(at).slice(11)).join()]));
  assert.deepEqual(starts(), { 12: '13:30,14:00', 14: '11:00,11:30', 16: '15:00', 17: '06:00,06:30' });
  assert.deepEqual(starts({ lastDay: '2027-01-13' }), { 12: '13:30,14:00' }, 'not after the insurance ends');
  assert.deepEqual(freeStarts({ ...calendar, days: [] }, { minutes: 180, now, lastDay: '2030-01-01' }), []);
  // A 24-hour job takes an early start when there is no other.
  const soon = { ...calendar, days: [day('2027-01-13', [['06:00', '22:00']])] }, deadline = new Date(adelaideInstant('2027-01-13', '07:00')).toISOString();
  assert.deepEqual(freeStarts(soon, { minutes: 180, now, lastDay: '2030-01-01', deadline })[0].starts.map(at => adelaideWall(at).slice(11)), ['06:00', '06:30', '07:00']);
});

test('time commands and answers carry nothing else', () => {
  const times = { starts_at: '2027-01-12T00:00:00.000Z', ends_at: '2027-01-12T03:00:00.000Z' };
  assert.deepEqual(readTimeCommand({ action: 'offer', id: id.toUpperCase(), ...times }), { action: 'offer', id, ...times });
  assert.deepEqual(readTimeCommand({ action: 'book', id, ...times }), { action: 'book', id, ...times });
  assert.deepEqual(readTimeCommand({ action: 'accept', id }), { action: 'accept', id });
  for (const wrong of [null, {}, { action: 'accept', id: 'x' }, { action: 'accept', id, role: 'technician' }, { action: 'offer', id }, { action: 'offer', id, ...times, role: 'customer' },
    { action: 'offer', id, ...times, ends_at: times.starts_at }, { action: 'offer', id, ...times, ends_at: '2027-01-12T00:15:00.000Z' }, { action: 'offer', id, ...times, ends_at: '2027-01-12T11:00:00.000Z' }, { action: 'offer', id, starts_at: 'infinity', ends_at: 'infinity' }])
    assert.throws(() => readTimeCommand(wrong));
  const view = { open: true, offer: { id, by: 'technician', ...times }, minutes: 180, suggestions: [times] };
  assert.equal(readTimeView(view), view);
  for (const wrong of [{ ...view, email: 'x' }, { ...view, offer: { ...view.offer, by: 'staff' } }, { ...view, minutes: 0 }, { ...view, suggestions: [{ starts_at: 'x', ends_at: 'y' }] }]) assert.throws(() => readTimeView(wrong));
});
