import test from 'node:test';
import assert from 'node:assert/strict';
import { autoFinishOn, customerAnswer, lastDay, readCustomerAnswer } from '../../src/domain/care/finish-job.mjs';

test('jobs finish by themselves only when switched on, and practice never touches real money', () => {
  const emails = { NOTIFICATIONS_EMAIL: 'on', RESEND_API_KEY: 're_x', SKYCAR_PUBLIC_URL: 'https://skycar.test' };
  const on = (AUTO_FINISH_JOBS, STRIPE_SECRET_KEY, more = {}) => autoFinishOn({ AUTO_FINISH_JOBS, STRIPE_SECRET_KEY, ...more });
  for (const value of [undefined, '', 'off', 'true']) assert.equal(on(value, 'sk_test_x', emails), false);
  assert.equal(on('practice', 'sk_test_x'), true);
  for (const key of ['sk_live_x', 'rk_live_x', '', undefined]) assert.equal(on('practice', key, emails), false);
  assert.equal(on('on', 'sk_live_x', emails), true);
  assert.equal(on('on', 'sk_live_x'), false, 'real money needs emails, so the customer is told first');
});

test('the deadline is shown as the day it ends, in Adelaide', () => {
  assert.equal(lastDay('2026-12-24T13:30:00Z'), 'Thursday 24 December');
});

test('the technician sees the customer’s answer, and a deadline only while it is open', () => {
  const by = '2026-12-24T13:30:00Z';
  assert.deepEqual(customerAnswer('awaiting_review', by), { answer: 'waiting', finish_by: by });
  assert.deepEqual(customerAnswer('confirmed', by), { answer: 'finished', finish_by: null });
  assert.deepEqual(customerAnswer('issue_reported', null), { answer: 'problem', finish_by: null });
  assert.equal(customerAnswer(null, null), null);
  for (const bad of [null, {}, { answer: 'waiting', finish_by: 'soon' }, { answer: 'paid', finish_by: null }]) assert.throws(() => readCustomerAnswer(bad));
});
