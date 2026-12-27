import assert from 'node:assert/strict';
import test from 'node:test';
import { clock, date, dateRange } from '../../src/domain/care/when.mjs';

const now = Date.parse('2026-12-27T00:00:00Z');
test('times are short, in Adelaide time, with the year only when it is far away', () => {
  assert.equal(date('2026-12-28T11:09:00Z', now), 'Mon 28 Dec, 9:39 pm');
  assert.equal(date('2027-01-08T00:00:00Z', now), 'Fri 8 Jan, 10:30 am');
  assert.equal(date('2025-01-08T00:00:00Z', now), 'Wed 8 Jan 2025, 10:30 am');
  assert.equal(clock('2026-12-28T11:09:00Z'), '9:39 pm');
});
test('a range names the day once, unless it ends on another day', () => {
  assert.equal(dateRange('2027-01-08T00:00:00Z', '2027-01-08T04:00:00Z', now), 'Fri 8 Jan, 10:30 am to 2:30 pm');
  assert.equal(dateRange('2027-01-08T00:00:00Z', '2027-01-09T04:00:00Z', now), 'Fri 8 Jan, 10:30 am to Sat 9 Jan, 2:30 pm');
});
test('the hour that happens twice when daylight saving ends keeps its offset', () => {
  assert.equal(date('2027-04-03T16:00:00Z', now), 'Sun 4 Apr, 2:30 am GMT+10:30');
  assert.equal(date('2027-04-03T17:00:00Z', now), 'Sun 4 Apr, 2:30 am GMT+09:30');
  assert.equal(date('2027-04-03T18:00:00Z', now), 'Sun 4 Apr, 3:30 am');
});
