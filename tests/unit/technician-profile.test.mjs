import test from 'node:test';
import assert from 'node:assert/strict';
import { readTechnicianProfile, describeTechnicianProfile } from '../../src/domain/care/technician-profile.mjs';

const profile = { rating_average: 4.8, rating_count: 12, jobs_completed: 34, next_available: '2027-01-07' };

test('a verified profile keeps only the four public facts', () => {
  assert.deepEqual(readTechnicianProfile({ ...profile, phone: '0400000000' }), profile);
});

test('missing or inconsistent details are left out instead of shown as zero', () => {
  for (const bad of [undefined, null, 'x', {}, { ...profile, rating_average: 6 }, { ...profile, rating_average: null },
    { ...profile, rating_count: 0 }, { ...profile, jobs_completed: -1 }, { ...profile, jobs_completed: '34' },
    { ...profile, next_available: 'soon' }, { ...profile, next_available: '2027-13-40' }]) {
    assert.equal(readTechnicianProfile(bad), undefined);
  }
});

test('wording covers experienced, single and new technicians', () => {
  const experienced = describeTechnicianProfile(profile);
  assert.equal(experienced.rating, '4.8');
  assert.equal(experienced.reviews, '12 verified reviews');
  assert.equal(experienced.jobs, '34 jobs completed');
  assert.match(experienced.next, /^Thu,? 7 Jan$/);
  // With free times sent next to the price, the day is the first of them, in Adelaide.
  assert.match(describeTechnicianProfile(profile, '2027-01-01T19:30:00.000Z').next, /^Sat,? 2 Jan$/);
  const one = describeTechnicianProfile({ ...profile, rating_average: 5, rating_count: 1, jobs_completed: 1 });
  assert.deepEqual([one.rating, one.reviews, one.jobs], ['5.0', '1 verified review', '1 job completed']);
  assert.deepEqual(describeTechnicianProfile({ rating_average: null, rating_count: 0, jobs_completed: 0, next_available: null }),
    { rating: null, reviews: 'No reviews yet', jobs: 'New to Skycar', next: 'Ask Skycar' });
});
