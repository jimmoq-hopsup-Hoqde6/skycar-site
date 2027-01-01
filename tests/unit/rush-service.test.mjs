import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayRange, readNeeded, readNeededView, readOfferedTimes, readPlan, readTopProgress, rushOn, timesToOffer } from '../../src/domain/care/needed.mjs';
import { adelaideWall } from '../../src/domain/care/agree-time.mjs';
import { readTechnicianCommand } from '../../src/domain/technician/commands.mjs';
import { readTechnicianInbox } from '../../src/domain/technician/inbox.mjs';
import { quickRequest, readQuickRequests } from '../../src/domain/technician/quick-quote.mjs';
import { dispatchJobs } from '../../src/server/care/job-dispatch.mjs';
import { guestHandler, guestStatusHandler } from '../../src/server/care/guest-http.mjs';
import { runRushRefunds } from '../../src/server/care/rush-refunds.mjs';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', key = 'd35e8b9f-75a0-4d0d-8393-26527c451616';
const now = Date.parse('2027-01-11T22:30:00Z'); // Tue 12 January, 9 am in Adelaide
const time = (from, to) => ({ starts_at: new Date(from).toISOString(), ends_at: new Date(to).toISOString() });
const calendar = { today: '2027-01-12', published: true, days: Array.from({ length: 30 }, (_, n) => ({ date: addDays('2027-01-12', n), works: n !== 3, open: n === 3 ? [] : [{ starts: '08:00', ends: '17:00' }], blocks: [], jobs: [] })) };
const days = times => times.map(item => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(new Date(item.starts_at)));

test('the 24-hour service needs its own setting, and practice needs a Stripe test key', () => {
  assert.equal(rushOn({}), false); assert.equal(rushOn({ RUSH_SERVICE: 'true' }), false); assert.equal(rushOn({ RUSH_SERVICE: 'on' }), true);
  assert.equal(rushOn({ RUSH_SERVICE: 'practice', STRIPE_SECRET_KEY: 'sk_live_x' }), false); assert.equal(rushOn({ RUSH_SERVICE: 'practice', STRIPE_SECRET_KEY: 'sk_test_x' }), true);
});
test('a customer picks a window with a day inside it, or the 24-hour service at the extra they saw', () => {
  assert.deepEqual(dayRange('week', now), { first: '2027-01-12', last: '2027-01-19' });
  assert.deepEqual(readNeeded({ window: 'week', day: '2027-01-19' }, now), { window: 'week', day: '2027-01-19' });
  assert.deepEqual(readNeeded({ window: 'flexible' }, now), { window: 'flexible', day: null });
  assert.deepEqual(readNeeded({ window: 'rush', extra_cents: 8800 }, now), { window: 'rush', day: null, extra_cents: 8800 });
  for (const wrong of [null, {}, { window: 'today' }, { window: 'week', day: '2027-01-20' }, { window: 'week', day: '2027-01-11' }, { window: 'week', day: '2027-02-30' }, { window: 'week', extra_cents: 8800 },
    { window: 'rush' }, { window: 'rush', extra_cents: 0 }, { window: 'rush', extra_cents: 8800, day: '2027-01-12' }, { window: 'constructor' }]) assert.throws(() => readNeeded(wrong, now));
});
test('suggested times fit the window, the preferred day and the 24 hours', () => {
  const offer = wanted => timesToOffer(calendar, { minutes: 180, now, lastDay: '2030-01-01', wanted });
  const wall = times => times.map(item => adelaideWall(Date.parse(item.starts_at)).slice(8));
  // The next free days, each at another part of the day. Today from noon.
  assert.deepEqual(wall(offer(null)), ['12T12:00', '13T11:00', '14T14:00']);
  assert.deepEqual(wall(offer({ last_day: '2027-01-26', day: '2027-01-20', deadline: null })), ['20T08:00', '20T11:00', '20T14:00']);
  // Hours from 6 am to 10 pm, as on the test site: still a normal working day.
  const long = { ...calendar, days: calendar.days.map(item => ({ ...item, open: [{ starts: '06:00', ends: '22:00' }] })) };
  assert.deepEqual(wall(timesToOffer(long, { minutes: 180, now, lastDay: '2030-01-01', wanted: { last_day: null, day: '2027-01-20', deadline: null } })), ['20T08:00', '20T11:30', '20T15:00']);
  // Nearly full on that day: one time there, the others close by.
  const busy = { ...calendar, days: calendar.days.map(item => item.date === '2027-01-20' ? { ...item, open: [{ starts: '08:00', ends: '11:30' }] } : item) };
  assert.deepEqual(wall(timesToOffer(busy, { minutes: 180, now, lastDay: '2030-01-01', wanted: { last_day: null, day: '2027-01-20', deadline: null } })), ['19T11:00', '20T08:00', '21T14:00']);
  // Not free on the day they'd like: the days around it.
  assert.deepEqual(days(offer({ last_day: '2027-01-19', day: '2027-01-15', deadline: null })), ['2027-01-13', '2027-01-14', '2027-01-16']);
  // Start within 24 hours: today from noon (three hours' notice), tomorrow before 9 am.
  const deadline = new Date(now + 86_400_000).toISOString(), soon = offer({ last_day: '2027-01-13', day: null, deadline });
  assert.deepEqual(wall(soon), ['12T12:00', '12T14:00', '13T08:30']); assert.ok(soon.every(item => item.starts_at <= deadline));
  assert.deepEqual(timesToOffer(calendar, { minutes: 180, now, lastDay: '2027-01-11', wanted: null }), [], 'never after the insurance ends');
});
test('a technician sends up to three different times with a price, or none', () => {
  const quote = times => readTechnicianCommand({ action: 'quote', payload: { scope_summary: 'Repair the bumper.', total_price_cents: 50000, ...(times ? { times } : {}) } });
  const at = n => time(now + n * 86_400_000, now + n * 86_400_000 + 3 * 3_600_000);
  quote(); quote([at(1), at(2), at(3)]);
  for (const wrong of [[at(1), at(1)], [at(1), at(2), at(3), at(4)], [time(now, now)], [{ ...at(1), note: 'x' }], [time(now, now + 11 * 3_600_000)], 'soon']) assert.throws(() => quote(wrong), JSON.stringify(wrong));
  assert.throws(() => readTechnicianCommand({ action: 'decline', payload: { times: [] } }));
  assert.deepEqual(readOfferedTimes([]), []);
});
test('the technician’s list carries when the customer needs it, and how far they are from the top', () => {
  const plan = { last_day: '2027-01-19', day: null, deadline: null, extra_cents: 0, minutes: 180, times: [time(now, now + 1_800_000)], offered: [] };
  const request = quickRequest({ id, description: 'A scratch on the bumper' }, null, null, plan);
  assert.equal(readQuickRequests([request], [id])[0].plan, plan);
  assert.ok(!Object.hasOwn(quickRequest({ id, description: 'A scratch on the bumper' }, null, null), 'plan'));
  for (const wrong of [{ ...plan, minutes: 5 }, { ...plan, day: 'Tuesday' }, { ...plan, more: 1 }, { ...plan, times: [{}] }]) assert.throws(() => readPlan(wrong));
  const top = { top: false, jobs: 4, ratings: 2, average: null, need_jobs: 50, need_ratings: 5, need_average: 4.8 };
  const profile = { expert_id: id, business_name: 'Example', description: 'Example', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-01-01' };
  readTechnicianInbox({ profile, jobs: [], has_more: false, top }); assert.throws(() => readTopProgress({ ...top, jobs: '4' }));
});
test('the booking page leaves out an answer it can’t read', () => {
  const rush = { active: true, reason: null, deadline: new Date(now).toISOString(), extra_cents: 8800, refund: null }, view = { window: 'rush', last_day: '2027-01-13', day: null, rush };
  assert.equal(readNeededView(view), view); assert.equal(readNeededView(null), undefined);
  assert.equal(readNeededView({ ...view, rush: { ...rush, refund: 'maybe' } }), undefined);
});

const details = { name: 'Synthetic Tester', email: 'fixture@example.com', phone: '0400 000 000', suburb: 'Adelaide', postcode: '5000', vehicle: 'Synthetic car', service: 'repair', description: 'Deep scratch on the door', preferred_window: 'flexible', consent: true };
const post = body => new Request('http://localhost:3000/api/v1/care/guest-requests', { method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) });
test('when they need it goes beside the request, never inside it', async () => {
  const saved = []; const send = guestHandler({ enabled: () => true, save: async (...args) => { saved.push(args); return { id, stage: 'request_received', created_at: new Date(now).toISOString() }; } });
  assert.equal((await send(post({ ...details, needed: { window: 'rush', extra_cents: 8800 } }))).status, 201);
  assert.ok(!Object.hasOwn(saved[0][1], 'needed')); assert.deepEqual(saved[0].at(-1), { window: 'rush', day: null, extra_cents: 8800 }); assert.equal(saved[0].length, 12);
  assert.equal((await send(post({ ...details, needed: { window: 'someday' } }))).status, 400);
  assert.equal((await send(post({ ...details, service: 'cleaning', needed: { window: 'rush', extra_cents: 8800 } }))).status, 400);
  assert.equal((await send(post(details))).status, 201); assert.equal(saved.length, 2);
});
test('a request without its time is not reported as saved to a phone that sent one', async () => {
  const row = { id, stage: 'request_received', created_at: new Date(now).toISOString() };
  const ask = async (query, complete) => (await (await guestStatusHandler({ enabled: () => true, find: async () => row, complete: async () => complete, receiptHeaders: () => ({}) })(new Request(`http://localhost:3000/x?photos=0${query}`, { method: 'POST', headers: { origin: 'http://localhost:3000', 'idempotency-key': key } }))).json()).data;
  assert.equal(await ask('&needed=1', false), null); assert.equal((await ask('&needed=1', true)).id, id); assert.equal((await ask('', false)).id, id);
});
test('24-hour jobs are looked after before the jobs that are due, and never stop them', async () => {
  const names = [], db = failing => ({ rpc: async name => { names.push(name); return name === 'care_rush_run' && failing ? { error: {} } : { data: name === 'care_due_job_dispatches' ? [] : 0, error: null }; } });
  await dispatchJobs({ db: db(false), rush: true }); assert.deepEqual(names, ['care_rush_run', 'care_due_job_dispatches']);
  assert.equal((await dispatchJobs({ db: db(true), rush: true })).failed, 1); assert.equal(names.at(-1), 'care_due_job_dispatches');
});

const row = { journey_id: id, payment_intent: 'pi_1' };
const world = ({ existing = [], status = 'succeeded', fail } = {}) => { const log = [];
  return { log, deps: { due: async () => [row], list: async () => existing, create: async () => { log.push('create'); if (fail) throw fail; return { id: 're_1', status }; }, record: async () => { log.push('record'); },
    save: async (_, refund, outcome) => { log.push(`${refund}:${outcome}`); }, refused: error => error.message === 'refused', alert: () => { log.push('alert'); } } }; };
test('the extra goes back once, and the booking’s payment is updated first', async () => {
  let w = world(); assert.deepEqual(await runRushRefunds(w.deps), { done: 1, waiting: 0, staff: 0 }); assert.deepEqual(w.log, ['create', 'record', 're_1:done']);
  w = world({ existing: [{ id: 're_0', status: 'succeeded', metadata: { skycar_rush: id } }] }); await runRushRefunds(w.deps); assert.deepEqual(w.log, ['record', 're_0:done'], 'an earlier try is never repeated');
  w = world({ existing: [{ id: 're_other', status: 'succeeded', metadata: {} }], status: 'pending' }); await runRushRefunds(w.deps); assert.deepEqual(w.log, ['create', 'record', 're_1:pending']);
});
test('a refund that can’t go by itself is given to staff; a lost connection is tried again', async () => {
  let w = world({ fail: new Error('refused') }); assert.equal((await runRushRefunds(w.deps)).staff, 1); assert.deepEqual(w.log, ['create', 'null:staff', 'alert']);
  w = world({ status: 'failed' }); await runRushRefunds(w.deps); assert.deepEqual(w.log, ['create', 're_1:staff', 'alert']);
  const quiet = console.error; console.error = () => {};
  w = world({ fail: new Error('network') }); assert.equal((await runRushRefunds(w.deps)).waiting, 1); assert.deepEqual(w.log, ['create']); console.error = quiet;
});
