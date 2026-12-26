import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountEmailLimit, renderAccountEmail, sendAccountEmail } from '../../src/server/auth/account-email.mjs';

const link = 'https://skycar.test/auth/confirm?flow=signup&next=%2Fgarage&token_hash=abc';

test('each account email carries its link and says what to do if it wasn’t asked for', () => {
  for (const kind of ['signup', 'existing', 'recovery']) {
    const { subject, text, html } = renderAccountEmail(kind, link);
    assert.match(subject, /Skycar/);
    assert.ok(text.includes(link)); assert.ok(html.includes(link.replaceAll('&', '&amp;')));
    for (const body of [text, html]) { assert.match(body, /you can ignore this email/); assert.doesNotMatch(body, /booked a service/); }
  }
  assert.throws(() => renderAccountEmail('other', link));
});

test('a busy email service is tried once more with the same key, and failures never name the person', async t => {
  const logged = []; t.mock.method(console, 'error', line => logged.push(line));
  const attempt = async outcomes => {
    const sent = [];
    const ok = await sendAccountEmail({ kind: 'signup', to: 'a@example.test', link, wait: async () => {}, send: async message => { sent.push(message); return { outcome: outcomes.shift(), error: 'PROVIDER_HTTP_500' }; } });
    return { ok, sent };
  };
  assert.deepEqual([(await attempt(['sent'])).sent.length, logged.length], [1, 0]);
  const retried = await attempt(['retry', 'sent']);
  assert.equal(retried.ok, true); assert.equal(retried.sent[0].idempotencyKey, retried.sent[1].idempotencyKey);
  assert.equal((await attempt(['retry', 'retry'])).ok, false);
  const failed = await attempt(['failed']);
  assert.equal(failed.ok, false); assert.equal(failed.sent.length, 1);
  assert.equal(logged.length, 2); assert.doesNotMatch(logged.join(), /example\.test|token_hash/);
});

test('the limits count scrambled people and refuse to guess when the count fails', async () => {
  const calls = []; let reply = { data: 'ok', error: null };
  const take = createAccountEmailLimit({ db: () => ({ rpc: async (...call) => { calls.push(call); return reply; } }), secret: () => 's' });
  assert.equal(await take('a@example.test', '203.0.113.9'), 'ok');
  await take('a@example.test', '203.0.113.10');
  const [[name, first], [, second]] = calls;
  assert.equal(name, 'account_email_take');
  assert.match(first.p_recipient, /^[0-9a-f]{64}$/); assert.match(first.p_visitor, /^[0-9a-f]{64}$/);
  assert.equal(first.p_recipient, second.p_recipient); assert.notEqual(first.p_visitor, second.p_visitor);
  for (reply of [{ data: null, error: { message: 'x' } }, { data: 'other', error: null }]) await assert.rejects(take('a@example.test', 'x'));
});
