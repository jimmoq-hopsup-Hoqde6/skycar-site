import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderJourneyEmail, formatAppointment, NOTIFICATION_KINDS } from '../../src/server/notifications/templates.mjs';
import { createResendSender, createRecordingSender, isSendableEmail } from '../../src/server/notifications/email-sender.mjs';
import { dispatchJourneyNotifications } from '../../src/server/notifications/dispatcher.mjs';

const JOURNEY = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const BASE = 'https://skycar.au';

test('every kind renders a subject, text and html with a link to the journey page', () => {
  assert.deepEqual(NOTIFICATION_KINDS, ['request_sent', 'quote_late', 'booking_late', 'quote_ready', 'booking_confirmed', 'job_completed', 'finish_reminder', 'finished_automatically', 'booking_cancelled', 'job_invited', 'quote_reminder', 'technician_on_the_way', 'cleaning_booked', 'payer_paid', 'payer_expired', 'booking_released', 'fix_needed', 'fix_time_offered', 'fix_booked', 'fix_check', 'rain_expected', 'rain_expected_technician', 'extra_work', 'clean_due', 'new_message', 'new_message_technician', 'chosen_technician', 'time_offered', 'time_offered_technician', 'time_agreed_technician', 'split_wanted_technician', 'split_ready', 'cancel_offered', 'cancel_offered_technician', 'cancelled_together_technician']);
  for (const kind of NOTIFICATION_KINDS) {
    const page = ['job_invited', 'split_wanted_technician', 'quote_reminder', 'cleaning_booked', 'fix_needed', 'fix_booked', 'rain_expected_technician', 'new_message_technician', 'chosen_technician', 'time_offered_technician', 'time_agreed_technician', 'cancel_offered_technician', 'cancelled_together_technician'].includes(kind) ? 'technician/jobs' : 'care/journey';
    const email = renderJourneyEmail({ kind, journeyId: JOURNEY, service: 'repair' }, { baseUrl: BASE });
    assert.ok(email.subject.length > 5 && email.subject.length < 90, kind);
    assert.match(email.text, new RegExp(`https://skycar\\.au/${page}/${JOURNEY}`), kind);
    assert.match(email.html, new RegExp(`href="https://skycar\\.au/${page}/${JOURNEY}(#messages|#time|#plan|#price-split|#insurer-invoice)?"`), kind);
    assert.match(email.text, /scratch and dent repair/, kind);
  }
});

test('emails say a job finishes by itself only while that is switched on', () => {
  for (const kind of ['job_completed', 'fix_check', 'finish_reminder']) {
    const text = autoFinish => renderJourneyEmail({ kind, journeyId: JOURNEY, service: 'repair' }, { baseUrl: BASE, autoFinish }).text;
    assert.match(text(true), /finishes by itself/, kind);
    assert.doesNotMatch(text(false), /by itself/, kind);
  }
});

test('the finished email promises photos only where they are compulsory (D-019)', () => {
  const text = service => renderJourneyEmail({ kind: 'job_completed', journeyId: JOURNEY, service }, { baseUrl: BASE }).text;
  assert.match(text('repair'), /added photos/);
  assert.doesNotMatch(text('cleaning'), /photos/);
});

test('a technician email never says they booked a service', () => {
  const { html } = renderJourneyEmail({ kind: 'job_invited', journeyId: JOURNEY, service: 'repair' }, { baseUrl: BASE });
  assert.match(html, /Skycar technician/);
  assert.doesNotMatch(html, /you booked/);
});

test('booking confirmation shows the appointment in Adelaide time', () => {
  // 23:30 UTC on 9 Dec = 10:00 on 10 Dec in Adelaide (UTC+10:30, daylight time).
  assert.equal(formatAppointment('2026-12-09T23:30:00Z', '2026-12-10T01:30:00Z'), 'Thursday 10 December, 10:00am–12:00pm');
  const email = renderJourneyEmail({ kind: 'booking_confirmed', journeyId: JOURNEY, service: 'cleaning', startsAt: '2026-12-09T23:30:00Z', endsAt: '2026-12-10T01:30:00Z' }, { baseUrl: BASE });
  assert.equal(email.subject, 'Booking confirmed: Thursday 10 December, 10:00am–12:00pm');
  assert.equal(formatAppointment(null), null);
  assert.equal(formatAppointment('not a date'), null);
  assert.equal(renderJourneyEmail({ kind: 'booking_confirmed', journeyId: JOURNEY }, { baseUrl: BASE }).subject, 'Your Skycar booking is confirmed');
});

test('rendering refuses unknown kinds, bad ids and non-https links', () => {
  assert.throws(() => renderJourneyEmail({ kind: 'marketing', journeyId: JOURNEY }, { baseUrl: BASE }), /UNKNOWN_KIND/);
  assert.throws(() => renderJourneyEmail({ kind: 'quote_ready', journeyId: '../../x' }, { baseUrl: BASE }), /INVALID_JOURNEY/);
  assert.throws(() => renderJourneyEmail({ kind: 'quote_ready', journeyId: JOURNEY }, { baseUrl: 'http://skycar.au' }), /INVALID_BASE_URL/);
});

test('address check', () => {
  assert.equal(isSendableEmail('pat@example.com'), true);
  for (const bad of [null, '', 'pat', 'pat@', 'pat @x.com', `${'a'.repeat(250)}@x.com`]) assert.equal(isSendableEmail(bad), false, String(bad));
});

function fakeFetch(status, body = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: status >= 200 && status < 300, status, json: async () => body }; };
  return { fetchImpl, calls };
}
const message = { to: 'pat@example.com', subject: 'S', text: 'T', html: '<p>T</p>', idempotencyKey: 'skycar-journey-notification-7' };

test('Resend sender sends once with the idempotency key and maps responses', async () => {
  const ok = fakeFetch(200, { id: 'msg_123' });
  const send = createResendSender({ apiKey: 're_test_1234567890', from: 'Skycar <info@skycar.au>', replyTo: 'info@skycar.au', fetchImpl: ok.fetchImpl });
  const sent = await send(message);
  assert.deepEqual([sent.outcome, sent.messageId, sent.error], ['sent', 'msg_123', null]);
  assert.equal(ok.calls.length, 1);
  assert.equal(ok.calls[0].url, 'https://api.resend.com/emails');
  assert.equal(ok.calls[0].init.headers['Idempotency-Key'], 'skycar-journey-notification-7');
  assert.deepEqual(JSON.parse(ok.calls[0].init.body), { from: 'Skycar <info@skycar.au>', to: ['pat@example.com'], subject: 'S', text: 'T', html: '<p>T</p>', reply_to: 'info@skycar.au' });

  for (const [status, outcome, error] of [[429, 'retry', 'PROVIDER_HTTP_429'], [503, 'retry', 'PROVIDER_HTTP_503'], [401, 'retry', 'PROVIDER_AUTH'], [422, 'failed', 'PROVIDER_HTTP_422']]) {
    const result = await createResendSender({ apiKey: 're_test_1234567890', from: 'info@skycar.au', fetchImpl: fakeFetch(status).fetchImpl })(message);
    assert.deepEqual([result.outcome, result.error], [outcome, error], String(status));
  }
  const network = await createResendSender({ apiKey: 're_test_1234567890', from: 'info@skycar.au', fetchImpl: async () => { throw new TypeError('boom pat@example.com'); } })(message);
  assert.deepEqual([network.outcome, network.error], ['retry', 'PROVIDER_NETWORK'], 'provider error text is never passed on');
  const noAddress = fakeFetch(200);
  const skipped = await createResendSender({ apiKey: 're_test_1234567890', from: 'info@skycar.au', fetchImpl: noAddress.fetchImpl })({ ...message, to: null });
  assert.deepEqual([skipped.outcome, noAddress.calls.length], ['skipped', 0]);
  assert.throws(() => createResendSender({ apiKey: 'sk_live_x', from: 'info@skycar.au' }), /EMAIL_CONFIG_INVALID/);
});

function fakeStore(rows, finishResult = (id, outcome) => (outcome === 'retry' ? 'pending' : outcome)) {
  const finished = [];
  return {
    finished,
    claim: async limit => rows.slice(0, limit),
    finish: async (id, outcome, messageId, error) => { finished.push({ id, outcome, messageId, error }); return finishResult(id, outcome); },
  };
}
const row = (id, extra = {}) => ({ id, kind: 'quote_ready', journey_id: JOURNEY, attempts: 1, email: 'pat@example.com', service: 'repair', starts_at: null, ends_at: null, ...extra });

test('dispatcher sends each claimed row once and records the outcome', async () => {
  const store = fakeStore([row(1), row(2, { email: null }), row(3, { kind: 'unknown_kind' })]);
  const sink = createRecordingSender();
  const logs = [];
  const summary = await dispatchJourneyNotifications({ ...store, send: sink.send, baseUrl: BASE, log: (event, fields) => logs.push({ event, ...fields }) });
  assert.deepEqual(summary, { claimed: 3, sent: 1, retry: 0, failed: 1, skipped: 1 });
  assert.equal(sink.sent.length, 1);
  assert.equal(sink.sent[0].idempotencyKey, 'skycar-journey-notification-1');
  assert.deepEqual(store.finished.map(f => [f.id, f.outcome, f.error]), [[1, 'sent', null], [2, 'skipped', 'NO_VALID_ADDRESS'], [3, 'failed', 'RENDER_FAILED']]);
  assert.ok(!JSON.stringify(logs).includes('pat@example.com'), 'logs never contain addresses');
});

test('dispatcher reports retries and survives a failed finish', async () => {
  const store = fakeStore([row(1), row(2)], (id) => { if (id === 2) throw new Error('db down'); return 'pending'; });
  const send = async () => ({ outcome: 'retry', messageId: null, error: 'PROVIDER_HTTP_503' });
  const logs = [];
  const summary = await dispatchJourneyNotifications({ ...store, send, baseUrl: BASE, log: event => logs.push(event) });
  assert.equal(summary.retry, 1);
  assert.ok(logs.includes('notification_finish_failed'));
});

test('dispatcher passes the limit to claim', async () => {
  let asked;
  await dispatchJourneyNotifications({ claim: async limit => { asked = limit; return []; }, finish: async () => 'sent', send: async () => ({}), baseUrl: BASE, limit: 7 });
  assert.equal(asked, 7);
});

test('wiring: off by default and hooked into every journey-changing route', () => {
  const run = readFileSync('src/server/notifications/run.ts', 'utf8');
  assert.match(run, /process\.env\.NOTIFICATIONS_EMAIL === 'on'/);
  for (const file of ['src/app/api/v1/care/journey/[id]/route.ts', 'src/app/api/v1/operations/care/route.ts', 'src/app/api/v1/technician/jobs/[id]/route.ts']) {
    assert.match(readFileSync(file, 'utf8'), /kickJourneyNotifications\(\)/, file);
  }
  const sweep = readFileSync('src/app/api/internal/notifications/dispatch/route.ts', 'utf8');
  assert.match(sweep, /timingSafeEqual/);
  assert.match(sweep, /secret\.length < 32/);
});
