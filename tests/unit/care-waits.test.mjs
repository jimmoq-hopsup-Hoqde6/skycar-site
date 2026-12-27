import test from 'node:test';
import assert from 'node:assert/strict';
import { answeredText, bookingWait, quoteWait, readWait, waitTime } from '../../src/domain/care/wait.mjs';
import { followUpWaits } from '../../src/server/care/waits.mjs';

const now = Date.parse('2027-01-12T03:00:00Z'); // 1:30 pm on a Tuesday in Adelaide
const wait = { kind: 'quote', asked: 4, asked_first: false, due_at: '2027-01-12T04:00:00Z', chased: false, emails: true };
const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301', expert = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';

test('times are plain Adelaide times', () => {
  assert.equal(waitTime('2027-01-12T04:00:00Z', now), '2:30 pm');
  assert.equal(waitTime('2027-01-12T22:30:00Z', now), '9:00 am tomorrow');
  assert.equal(waitTime('2027-01-14T22:30:00Z', now), '9:00 am on Friday');
});

test('each stage says what is happening and never claims more than is known', () => {
  const at = (extra, sentAt = '2027-01-12T02:59:30Z') => quoteWait({ wait: extra && { ...wait, ...extra }, sentAt, now, name: 'Paint Studio' });
  assert.equal(at(null).title, 'Connecting you to available technicians');
  assert.equal(at(null, '2027-01-12T02:00:00Z').stage, 'waiting', 'never connecting for long');
  assert.deepEqual(at({}), { stage: 'waiting', title: 'Sent to 4 technicians near you', next: 'We aim to have your first quote by 2:30 pm.' });
  assert.match(at({ asked: 1 }).title, /1 technician near/);
  assert.equal(at({ asked: 1, asked_first: true }).title, 'Sent to Paint Studio');
  assert.equal(at({ asked: 0 }).stage, 'none');
  assert.doesNotMatch(at({ asked: 0 }).next, /staff/);
  assert.equal(at({ due_at: '2027-01-12T02:59:00Z' }).stage, 'late');
  assert.doesNotMatch(at({ due_at: '2027-01-12T02:59:00Z' }).next, /staff/, 'only once staff have been told');
  assert.match(at({ due_at: '2027-01-12T02:59:00Z', chased: true }).next, /staff have been told/);
  assert.match(bookingWait({ wait: { ...wait, kind: 'booking' }, now }).next, /2:30 pm/);
  assert.equal(bookingWait({ wait: undefined, now }), null);
  assert.equal(answeredText(4, 1), '1 of 4 technicians has sent a quote. Choose now, or wait for more.');
  assert.equal(answeredText(2, 2), null);
});

test('an unreadable wait is left out', () => {
  assert.deepEqual(readWait({ ...wait, extra: 1 }), wait);
  for (const bad of [null, 'x', { ...wait, kind: 'other' }, { ...wait, asked: -1 }, { ...wait, due_at: 'soon' }]) assert.equal(readWait(bad), undefined);
});

const fakeDb = ({ reminders = [], overdue = [] }) => {
  const calls = [];
  return { calls, rpc: async (name, args) => { calls.push([name, args]); return { data: { care_quote_reminders: reminders, care_overdue_waits: overdue }[name] ?? true, error: null }; } };
};
const late = { journey_id: id, kind: 'quote', started_at: '2027-01-12T01:00:00Z' };

test('technicians are reminded, and the customer is told only after staff are', async t => {
  t.mock.method(console, 'error', () => {});
  const sent = [], db = fakeDb({ reminders: [{ journey_id: id, expert_id: expert, email: 'tech@example.com', service: 'repair' }], overdue: [late] });
  const options = { db, baseUrl: 'https://skycar.au', staffEmail: 'staff@example.com', pause: async () => {} };
  assert.deepEqual(await followUpWaits({ ...options, send: async m => { sent.push(m); return { outcome: 'sent' }; } }), { reminded: 1, chased: 1, failed: 0 });
  assert.deepEqual(sent.map(m => m.to), ['tech@example.com', 'staff@example.com']);
  assert.match(sent[0].text, new RegExp(`/technician/jobs/${id}`));
  assert.deepEqual(db.calls.at(-1), ['care_wait_chased', { p_journey: id, p_kind: 'quote', p_started_at: late.started_at }]);

  const broken = fakeDb({ overdue: [late] });
  assert.deepEqual(await followUpWaits({ ...options, db: broken, send: async () => ({ outcome: 'retry' }) }), { reminded: 0, chased: 0, failed: 1 });
  assert.ok(!broken.calls.some(([name]) => name === 'care_wait_chased'));

  const noStaff = fakeDb({ overdue: [late] });
  await followUpWaits({ ...options, db: noStaff, staffEmail: '', send: async () => ({ outcome: 'sent' }) });
  assert.deepEqual(noStaff.calls.map(([name]) => name), ['care_quote_reminders'], 'nobody to tell, so nothing is claimed');
});
