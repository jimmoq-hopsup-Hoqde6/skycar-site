import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStaffAlert, sendStaffAlert, STAFF_ALERT_FOR_ACTION, STAFF_ALERT_KINDS } from '../../src/server/notifications/staff-alerts.mjs';
import { createRecordingSender } from '../../src/server/notifications/email-sender.mjs';

const REQUEST = '3f2504e0-4f89-41d3-9a0c-0305e82c3301', BASE = 'https://skycar.example';
const alert = { kind: 'new_request', requestId: REQUEST, key: 'key-1', to: 'staff@example.com', baseUrl: BASE, wait: async () => {} };

test('every alert links to the staff queue and names the request only by its reference', () => {
  assert.deepEqual(STAFF_ALERT_KINDS, ['new_request', 'booking_requested', 'cancellation_requested', 'quote_late', 'booking_late', 'completion_issue', 'extra_payment_to_refund', 'rush_refund_to_send', 'agreed_refund_waiting']);
  for (const kind of STAFF_ALERT_KINDS) {
    const email = renderStaffAlert(kind, REQUEST, BASE);
    assert.match(email.subject, /^Skycar: .+ \(3f2504e0\)$/);
    assert.match(email.text, /https:\/\/skycar\.example\/operations\/care/);
    assert.match(email.html, /href="https:\/\/skycar\.example\/operations\/care"/);
  }
  assert.throws(() => renderStaffAlert('other', REQUEST, BASE), /UNKNOWN_KIND/);
  assert.throws(() => renderStaffAlert('new_request', '<b>', BASE), /INVALID_REQUEST/);
  assert.throws(() => renderStaffAlert('new_request', REQUEST, 'http://skycar.example'), /INVALID_BASE_URL/);
});

test('only the customer actions staff must answer raise an alert', () => {
  assert.deepEqual(Object.keys(STAFF_ALERT_FOR_ACTION), ['select_quote', 'request_cancel', 'report_completion_issue']);
  for (const kind of Object.values(STAFF_ALERT_FOR_ACTION)) assert.ok(STAFF_ALERT_KINDS.includes(kind));
});

test('a repeat of one action reuses its provider key; another action gets its own', async () => {
  const { send, sent } = createRecordingSender();
  await sendStaffAlert({ ...alert, send }); await sendStaffAlert({ ...alert, send }); await sendStaffAlert({ ...alert, key: 'key-2', send });
  assert.equal(sent[0].idempotencyKey, sent[1].idempotencyKey);
  assert.notEqual(sent[0].idempotencyKey, sent[2].idempotencyKey);
  assert.ok(!sent[0].idempotencyKey.includes('key-1'));
});

test('a temporary failure is retried twice; a permanent one is not', async () => {
  let calls = 0;
  assert.equal((await sendStaffAlert({ ...alert, send: async () => ({ outcome: ++calls < 3 ? 'retry' : 'sent' }) })).outcome, 'sent');
  assert.equal(calls, 3);
  calls = 0;
  assert.equal((await sendStaffAlert({ ...alert, send: async () => { calls++; return { outcome: 'failed' }; } })).outcome, 'failed');
  assert.equal(calls, 1);
});
