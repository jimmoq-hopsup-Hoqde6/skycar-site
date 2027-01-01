import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_MARK, jobBoard, placeJob, readMarks } from '../../src/domain/technician/job-board.mjs';
import { readTechnicianInbox } from '../../src/domain/technician/inbox.mjs';

const now = Date.parse('2026-12-28T00:00:00Z'), hours = n => new Date(now + n * 3_600_000).toISOString();
const job = (id, state, start = null, extra = {}) => ({ id, state, access: 'selected', created_at: hours(-50), appointment: start === null ? null : { starts_at: hours(start), ends_at: hours(start + 2) }, ...extra });
const says = (item, mark = {}) => { const { group, tone, label } = placeJob(item, { ...NO_MARK, ...mark }, now); return [group, tone, label]; };

test('only a booking that is known to be paid is called confirmed', () => {
  const booked = job('a', 'scheduled', 5);
  assert.deepEqual(says(booked, { paid: true }), ['booked', 'green', 'Confirmed and paid']);
  assert.deepEqual(says(booked, { paid: false }), ['booked', 'amber', 'Not paid yet']);
  assert.deepEqual(says(booked), ['booked', 'plain', 'Booked']);
  assert.deepEqual(says(job('a', 'scheduled', -5), { paid: true }), ['you', 'amber', 'The booked time has passed']);
});

test('each job says what comes next, and who has to do it', () => {
  assert.equal(says(job('a', 'booking_requested'))[2], 'Agree on a day and time');
  assert.deepEqual(says(job('a', 'booking_requested'), { time_from: 'customer' }), ['you', 'amber', 'The customer suggested a time']);
  assert.equal(says(job('a', 'booking_requested'), { time_from: 'technician' })[0], 'them');
  assert.deepEqual(says(job('a', 'in_progress', -1)), ['you', 'blue', 'Work started']);
  assert.deepEqual(says(job('a', 'cancellation_requested', 4)), ['them', 'red', 'Cancellation requested']);
  const done = job('a', 'completed', -30);
  assert.equal(says(done)[0], 'done');
  assert.deepEqual(says(done, { answer: 'waiting' }), ['them', 'plain', 'Waiting for the customer to sign off']);
  assert.deepEqual(says(done, { answer: 'problem', fix: 'needs_time' }), ['you', 'red', 'The customer reported a problem']);
  assert.equal(says(done, { answer: 'problem', fix: 'time_offered' })[0], 'them');
  assert.equal(says(done, { answer: 'problem', fix: 'support' })[0], 'them');
  assert.deepEqual(says(done, { answer: 'problem', fix: 'booked', fix_at: hours(40) }), ['booked', 'amber', 'Return visit booked']);
  assert.equal(says(job('a', 'review', null, { access: 'invited' }))[2], 'Waiting for your price');
});

test('24-hour jobs come first, and lose their frame once work has started or the 24 hours are over', () => {
  const rush = by => ({ ...NO_MARK, rush: hours(by) });
  const board = jobBoard([job('work', 'in_progress', -1), job('plain', 'booking_requested'), job('fast', 'booking_requested'), job('late', 'booking_requested')], { fast: rush(9), late: rush(-1) }, now);
  assert.deepEqual(board.you.map(row => [row.job.id, row.rush !== null]), [['fast', true], ['work', false], ['plain', false], ['late', false]]);
  assert.equal(placeJob(job('a', 'in_progress', -1), rush(9), now).rush, null);
});

test('booked jobs are listed by Adelaide day, soonest first, and finished ones newest first', () => {
  const board = jobBoard([job('c', 'scheduled', 14), job('b', 'scheduled', 1), job('a', 'scheduled', 0.5), job('back', 'completed', -90), job('old', 'completed', -90), job('new', 'completed', -20), job('older', 'completed', -800)], { back: { ...NO_MARK, answer: 'problem', fix: 'booked', fix_at: hours(15) } }, now);
  assert.deepEqual(board.days.map(({ day, rows }) => [day, rows.map(row => row.job.id)]), [['2026-12-28', ['a', 'b']], ['2026-12-29', ['c', 'back']]]);
  assert.deepEqual(board.months.map(({ month, rows }) => [month, rows.map(row => row.job.id)]), [['2026-12', ['new', 'old']], ['2026-11', ['older']]]);
});

test('the inbox only takes marks for the technician’s own jobs', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', mark = { ...NO_MARK, paid: true };
  assert.ok(readMarks({ [id]: mark }, [id]));
  for (const wrong of [[], { other: mark }, { [id]: { ...mark, paid: 'yes' } }, { [id]: { ...mark, customer: 'x' } }, { [id]: { paid: true } }, { [id]: { ...mark, rush: 'soon' } }]) assert.throws(() => readMarks(wrong, [id]), /Unsupported/);
  const inbox = access => ({ has_more: false, marks: { [id]: mark }, profile: { expert_id: id, business_name: 'Synthetic', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' },
    jobs: [{ id, kind: 'guest', vehicle: 'Car', service: 'repair', description: 'Scratch', postcode: '5000', state: access === 'selected' ? 'scheduled' : 'review', access, created_at: hours(0), contact: null, appointment: access === 'selected' ? { starts_at: hours(1), ends_at: hours(2) } : null }] });
  assert.ok(readTechnicianInbox(inbox('selected')));
  assert.throws(() => readTechnicianInbox(inbox('invited')), /Unsupported/);
});

test('the job a technician is on the way to comes first, and only without one is the next one pointed at', () => {
  const booked = job('a', 'scheduled', 1);
  assert.deepEqual(says(booked, { paid: true, trip: 'driving' }), ['you', 'blue', 'Your next job: you’re on your way']);
  assert.deepEqual(says(job('a', 'scheduled', -5), { paid: true, trip: 'arrived' }), ['you', 'blue', 'Your next job: you’ve arrived']);
  assert.deepEqual(says(booked, { paid: true, trip: 'paused' }), ['booked', 'amber', 'Trip paused']);
  const mark = (trip, paid = true) => ({ ...NO_MARK, paid, trip });
  const tap = marks => jobBoard([job('later', 'scheduled', 30), job('b', 'scheduled', 4), booked], { later: mark('none'), b: mark('none'), ...marks }, now).tap;
  assert.equal(tap({ a: mark('none') }), 'a');
  assert.equal(tap({ a: mark('paused') }), 'b');
  assert.equal(tap({ a: mark('none', false) }), 'b', 'nobody is sent to an unpaid job');
  for (const marks of [{ a: mark('driving') }, { a: mark('arrived') }, { a: mark(null), b: mark(null) }]) assert.equal(tap(marks), null);
  assert.equal(jobBoard([job('a', 'in_progress', -1), job('b', 'scheduled', 4)], { a: mark('arrived'), b: mark('none') }, now).tap, 'b', 'a started job no longer counts');
});
