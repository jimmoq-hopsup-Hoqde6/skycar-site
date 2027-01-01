import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarHandlers } from '../../src/server/technician/calendar-http.mjs';
import { jobName, readCalendarCommand, readTechnicianCalendar, readTechnicianWeek, spanText, weekPay, weekTitle } from '../../src/domain/technician/calendar.mjs';

const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', origin = 'https://app.example';
const calendar = { today: '2026-12-23', published: true, days: [{ date: '2026-12-23', works: true, open: [{ starts: '08:00', ends: '10:00' }],
  blocks: [{ id, source: 'skycar', starts: '10:00', ends: '24:00' }], jobs: [{ id, kind: 'booked', starts: '08:00', ends: '09:00' }] }] };
const block = { action: 'block', id, from: '2026-12-24', to: '2026-12-26', starts: null, ends: null };

const job = { id, kind: 'booked', service: 'repair', needs: ['paint'], package: null, vehicle: 'Mazda CX-5', place: 'Norwood', starts: '08:00', ends: '09:00', pay_cents: 65000, paid: 'held' };
const week = { today: '2026-12-31', monday: '2026-12-28', published: true, untimed: [id], requests: 2, terms: { gst: true, ready: true, reserve_percent: null },
  days: ['28', '29', '30', '31', '01', '02', '03'].map((n, i) => ({ date: `${i < 4 ? '2026-12' : '2027-01'}-${n}`, works: true, open: [], blocks: [], jobs: [] })) };
const withJobs = (...jobs) => ({ ...week, days: week.days.map((day, i) => i ? day : { ...day, jobs }) });

test('a block is whole days, or a time on one day', () => {
  for (const good of [block, { ...block, to: block.from, starts: '08:00', ends: '10:00' }, { action: 'open', id, date: null }, { action: 'open', id, date: '2026-12-24' }]) assert.equal(readCalendarCommand(good), good);
  for (const bad of [null, {}, { ...block, id: 'x' }, { ...block, to: '2026-12-23' }, { ...block, from: '2026-02-30' }, { ...block, starts: '08:00' }, { ...block, starts: '08:00', ends: '10:00' },
    { ...block, to: block.from, starts: '10:00', ends: '08:00' }, { ...block, note: 'dentist' }, { action: 'open', id }, { action: 'open', id, date: 'today' }, { action: 'delete', id, date: null }]) {
    assert.throws(() => readCalendarCommand(bad), JSON.stringify(bad));
  }
});

test('an unverified calendar is never shown', () => {
  assert.equal(readTechnicianCalendar(calendar), calendar);
  const day = calendar.days[0];
  for (const change of [{ open: [{ starts: '8:00', ends: '10:00' }] }, { blocks: [{ ...day.blocks[0], source: 'other' }] }, { jobs: [{ ...day.jobs[0], kind: 'secret' }] }, { works: 1 }, { date: '2026-13-01' }]) {
    assert.throws(() => readTechnicianCalendar({ ...calendar, days: [{ ...day, ...change }] }), JSON.stringify(change));
  }
});

test('an unverified week is never shown', () => {
  const good = withJobs(job);
  assert.equal(readTechnicianWeek(good), good);
  for (const bad of [null, { ...week, days: week.days.slice(1) }, { ...week, days: [...week.days].reverse() }, { ...week, requests: -1 }, { ...week, untimed: ['x'] }, { ...week, terms: { ...week.terms, gst: 'yes' } },
    withJobs({ ...job, kind: 'secret' }), withJobs({ ...job, pay_cents: 65000.5 }), withJobs({ ...job, paid: null }), withJobs({ ...job, vehicle: '' })]) assert.throws(() => readTechnicianWeek(bad), JSON.stringify(bad));
});

test('the pay for a week is confirmed work only', () => {
  const pay = jobs => weekPay(readTechnicianWeek(withJobs(...jobs)));
  assert.deepEqual(pay([job, { ...job, kind: 'done', paid: 'sent', pay_cents: 47500 }, { ...job, paid: 'waiting', pay_cents: 42000 }]), { jobs: 3, cents: 154500, unpaid_cents: 42000 });
  assert.deepEqual(pay([{ ...job, kind: 'requested', paid: 'waiting' }, { ...job, kind: 'offered', pay_cents: null, paid: null }, { ...job, kind: 'fix', pay_cents: null, paid: null }]), { jobs: 0, cents: 0, unpaid_cents: 0 });
});

test('jobs and weeks are named in plain words', () => {
  const name = (needs, service = 'repair', chosen = null) => jobName({ service, needs, package: chosen });
  assert.deepEqual([name(null), name(['other']), name(['paint']), name(['dent', 'pdr']), name(['dent', 'paint']), name(['dent', 'paint', 'wheels']), name(null, 'cleaning'), name(null, 'cleaning', 'full_detail')],
    ['Repair', 'Repair', 'Scratch repair', 'Dent repair', 'Scratch and dent repair', 'Scratch, dent and wheel repair', 'Cleaning', 'Full detail']);
  assert.deepEqual(['2027-02-01', '2027-03-29', '2026-12-28'].map(weekTitle), ['February 2027', 'Mar to Apr 2027', 'Dec 2026 to Jan 2027']);
});

test('times read the way people say them', () => {
  assert.deepEqual([['00:00', '24:00'], ['08:00', '12:30'], ['12:00', '24:00'], ['00:15', '13:05']].map(([starts, ends]) => spanText({ starts, ends })),
    ['All day', '8 am to 12:30 pm', '12 pm to midnight', '12:15 am to 1:05 pm']);
});

test('only the signed-in technician can change their calendar, and only from Skycar', async () => {
  const calls = [];
  const handlers = createCalendarHandlers({
    read: async date => { calls.push(date); return { account, data: week }; },
    change: async (...args) => { calls.push(args); return { account, data: week }; },
  }, { origin: { appOrigin: origin, environment: 'staging' }, logger: { info() {}, error() {} } });
  const url = `${origin}/api/v1/technician/calendar`;
  const read = await handlers.read(new Request(`${url}?week=2026-12-28`));
  assert.equal(read.status, 200); assert.equal(read.headers.get('x-skycar-account'), account); assert.match(read.headers.get('cache-control'), /no-store/);
  assert.equal((await handlers.read(new Request(`${url}?week=tomorrow`))).status, 400);
  const post = (body, headers = {}) => handlers.change(new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { origin, 'content-type': 'application/json', 'x-skycar-account': account, ...headers } }));
  assert.equal((await post(block)).status, 200);
  assert.deepEqual(calls, ['2026-12-28', [block, account, null]]);
  assert.equal((await post(block, { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post(block, { 'x-skycar-account': '' })).status, 400);
  assert.equal((await post({ ...block, to: 'never' })).status, 400);
  assert.equal(calls.length, 2, 'nothing refused reaches the database');
});
