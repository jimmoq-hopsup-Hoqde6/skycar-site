import test from 'node:test';
import assert from 'node:assert/strict';
import { directionsUrl, isToday, isTripList, jobSchedule, jobToTap, readTripCommand, readTripView, tripWindow } from '../../src/domain/care/trip.mjs';

const at = '2026-12-28T00:00:00.000Z';

test('trip commands carry only a drive time, never a location', () => {
  for (const command of [{ action: 'set_off', payload: { eta_minutes: 20 } }, { action: 'resume', payload: { eta_minutes: null } }, { action: 'pause', payload: {} }, { action: 'arrive', payload: {} }]) assert.deepEqual(readTripCommand(command), command);
  for (const command of [null, { action: 'set_off', payload: {} }, { action: 'set_off', payload: { eta_minutes: 0 } }, { action: 'set_off', payload: { eta_minutes: 20, latitude: -34.9 } }, { action: 'pause', payload: { reason: 'lunch' } }, { action: 'track', payload: {} }, { action: 'pause', payload: {}, actor: 'x' }]) assert.throws(() => readTripCommand(command), /Unsupported/);
});

test('a paused trip never carries an arrival time', () => {
  const trip = { status: 'driving', set_off_at: at, expected_at: at, arrived_at: null };
  assert.equal(readTripView({ state: 'scheduled', trip }).trip, trip);
  assert.equal(readTripView({ state: 'scheduled', trip: null, paid: false }).trip, null);
  for (const bad of [{ ...trip, status: 'paused' }, { ...trip, status: 'arrived', expected_at: null }, { ...trip, arrived_at: at }, { ...trip, set_off_at: 'soon' }]) assert.throws(() => readTripView({ state: 'scheduled', trip: bad }), /Unsupported/);
  assert.throws(() => readTripView(undefined), /Unsupported/);
});

test('driving opens on the Adelaide day of the booking and closes when its time is over', () => {
  // 9 to 11 am on 28 December in Adelaide, which is still 27 December in UTC.
  const window = now => tripWindow('2026-12-27T22:30:00Z', '2026-12-28T00:30:00Z', Date.parse(now));
  assert.equal(window('2026-12-27T13:29:00Z'), 'too_early');
  assert.equal(window('2026-12-27T13:30:00Z'), 'ready');
  assert.equal(window('2026-12-28T00:30:00Z'), 'over');
  // A job at 12:30 am can be set off for the evening before.
  const night = now => tripWindow('2026-12-28T14:00:00Z', '2026-12-28T16:00:00Z', Date.parse(now));
  assert.equal(night('2026-12-28T09:59:00Z'), 'too_early');
  assert.equal(night('2026-12-28T10:00:00Z'), 'ready');
  assert.equal(isToday('2026-12-28', Date.parse('2026-12-27T14:00:00Z')), true);
});

test('directions need a street address and are safely encoded', () => {
  const url = new URL(directionsUrl({ address: '2/14 King & Queen St', suburb: 'Norwood', postcode: '5067' }));
  assert.equal(url.origin + url.pathname, 'https://www.google.com/maps/dir/');
  assert.deepEqual(Object.fromEntries(url.searchParams), { api: '1', destination: '2/14 King & Queen St, Norwood 5067, Australia', travelmode: 'driving', dir_action: 'navigate' });
  for (const contact of [null, {}, { address: ' ', suburb: 'Norwood' }]) assert.equal(directionsUrl(contact), null);
});

test('the schedule holds confirmed work only, soonest first, by Adelaide day', () => {
  const job = (id, starts_at, extra = {}) => ({ id, access: 'selected', state: 'scheduled', appointment: { starts_at, ends_at: starts_at }, ...extra });
  const days = jobSchedule([job('c', '2026-12-28T14:00:00Z'), job('b', '2026-12-28T01:00:00Z'), job('a', '2026-12-27T22:30:00Z', { state: 'in_progress' }),
    job('x', at, { state: 'booking_requested' }), job('y', at, { state: 'completed' }), job('z', at, { access: 'invited' }), job('n', at, { appointment: null })]);
  assert.deepEqual(days.map(entry => [entry.day, entry.jobs.map(item => item.id)]), [['2026-12-28', ['a', 'b']], ['2026-12-29', ['c']]]);
});

test('the schedule points at the first job still to tap today, and only while no other job is the next one', () => {
  const now = Date.parse('2026-12-27T22:00:00Z'), job = (id, starts_at, state = 'scheduled') => ({ id, access: 'selected', state, appointment: { starts_at, ends_at: starts_at } });
  const days = jobSchedule([job('done', '2026-12-27T21:00:00Z', 'in_progress'), job('a', '2026-12-27T23:00:00Z'), job('b', '2026-12-28T01:00:00Z'), job('later', '2026-12-29T01:00:00Z')]);
  assert.equal(jobToTap(days, {}, now), 'a');
  assert.equal(jobToTap(days, { a: 'paused' }, now), 'b');
  for (const trips of [undefined, { a: 'driving' }, { b: 'arrived' }]) assert.equal(jobToTap(days, trips, now), null);
  assert.equal(jobToTap(days.slice(1), {}, now), null);
  assert.ok(isTripList({ a: 'driving' }) && !isTripList({ a: 'lost' }) && !isTripList([]));
});

test('the technician learns which other job is the next one', () => {
  const view = { state: 'scheduled', trip: null, paid: true };
  for (const other of [null, { id: 'a', starts_at: at }]) assert.ok(readTripView({ ...view, other }));
  for (const other of [{ id: 'a' }, { id: 'a', starts_at: 'soon' }, 'a']) assert.throws(() => readTripView({ ...view, other }), /Unsupported/);
});
