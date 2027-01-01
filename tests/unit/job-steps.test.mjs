import assert from 'node:assert/strict';
import test from 'node:test';
import { jobStep } from '../../src/domain/technician/job-steps.mjs';
import { withoutEstimate } from '../../src/domain/quoting/job-estimate.mjs';

test('the AI price leaves the words of a booked job, in every form it was saved', () => {
  assert.equal(withoutEstimate('Damage: Rear door: scratch. AI estimate $662–777, all fees and GST included. Customer note: near the school.'), 'Damage: Rear door: scratch. Customer note: near the school.');
  assert.equal(withoutEstimate('Damage selected: Bumper. Preliminary estimate A$1,100.50 to A$1,300.'), 'Damage selected: Bumper.');
  assert.equal(withoutEstimate('Damage: Bumper. AI estimate $662–777, all fees and G'), 'Damage: Bumper.');
  assert.equal(withoutEstimate('The AI estimate was wrong. Please look at it.'), 'The AI estimate was wrong. Please look at it.');
});

test('a booked job moves through Marcel’s six steps in order', () => {
  const job = { state: 'scheduled', trip: null, before: 0, after: 0 };
  assert.equal(jobStep(job), 'drive');
  assert.equal(jobStep({ ...job, trip: 'driving' }), 'arrive');
  assert.equal(jobStep({ ...job, trip: 'paused' }), 'arrive');
  assert.equal(jobStep({ ...job, trip: 'arrived' }), 'before');
  assert.equal(jobStep({ ...job, trip: 'arrived', before: 2 }), 'price');
  assert.equal(jobStep({ ...job, state: 'in_progress' }), 'after');
  assert.equal(jobStep({ ...job, state: 'in_progress', after: 1 }), 'done');
  assert.equal(jobStep({ ...job, state: 'completed' }), 'finished');
});

test('optional photos can be passed over, and only for the step that was skipped', () => {
  assert.equal(jobStep({ state: 'scheduled', trip: 'arrived', before: 0, after: 0, skipped: 'before' }), 'price');
  assert.equal(jobStep({ state: 'in_progress', trip: null, before: 0, after: 0, skipped: 'before' }), 'after');
  assert.equal(jobStep({ state: 'in_progress', trip: null, before: 0, after: 0, skipped: 'after' }), 'done');
});

test('requests, cancelled jobs and jobs without a time have no steps', () => {
  for (const state of ['review', 'quotes_ready', 'booking_requested', 'cancellation_requested', 'cancelled']) assert.equal(jobStep({ state, trip: null, before: 0, after: 0 }), null);
});
