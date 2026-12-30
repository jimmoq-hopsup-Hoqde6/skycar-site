import test from 'node:test';
import assert from 'node:assert/strict';
import { EARLY_ACCESS_WORDING } from '../../src/domain/rewards/teaser.mjs';
import { createEarlyAccessHandler, rewardsTeaserOn } from '../../src/server/rewards/early-access-http.mjs';

const ask = (body, headers = {}) => new Request('https://skycar.example/api/v1/early-access', { method: 'POST', body: JSON.stringify(body),
  headers: { origin: 'https://skycar.example', 'content-type': 'application/json', 'x-vercel-forwarded-for': '203.0.113.7', ...headers } });
function setup({ on = true, answer = { data: 'ok', error: null } } = {}) {
  const calls = [], logs = [];
  const log = line => logs.push(line);
  const handler = createEarlyAccessHandler({ on: () => on, secret: () => 'synthetic', db: () => ({ rpc: async (name, args) => { calls.push([name, args]); return answer; } }) },
    { logger: { info: log, warn: log, error: log } });
  return { handler, calls, logs };
}

test('off unless the setting is exactly on', () => {
  assert.equal(rewardsTeaserOn({ REWARDS_TEASER: 'on' }), true);
  for (const REWARDS_TEASER of [undefined, '', 'true', 'off']) assert.equal(rewardsTeaserOn({ REWARDS_TEASER }), false);
});
test('an email is saved with the words agreed to, and nothing personal is logged', async () => {
  const { handler, calls, logs } = setup();
  const reply = await handler(ask({ email: ' Pat@Example.test ' }));
  assert.equal(reply.status, 200); assert.deepEqual((await reply.json()).data, { joined: true });
  const [[name, args]] = calls;
  assert.equal(name, 'early_access_join'); assert.equal(args.p_email, 'pat@example.test'); assert.equal(args.p_wording, EARLY_ACCESS_WORDING);
  assert.match(args.p_visitor, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(logs.join(), /pat@|203\.0/i);
});
test('nothing is saved while it is off, from another site, or without a proper email', async () => {
  for (const [options, request, status] of [[{ on: false }, ask({ email: 'pat@example.test' }), 404], [{}, ask({ email: 'pat@example.test' }, { origin: 'https://other.example' }), 403],
    [{}, ask({ email: 'pat' }), 400], [{}, ask({}), 400], [{}, ask({ email: 'pat@example.test', name: 'Pat' }), 400]]) {
    const { handler, calls } = setup(options);
    assert.equal((await handler(request)).status, status); assert.deepEqual(calls, []);
  }
});
test('a limit and a fault each say what to do', async () => {
  for (const [answer, status] of [[{ data: 'visitor_reached' }, 429], [{ data: 'total_reached' }, 429], [{ data: null, error: { message: 'private' } }, 503], [{ data: 'other' }, 503]]) {
    const reply = await setup({ answer }).handler(ask({ email: 'pat@example.test' }));
    assert.equal(reply.status, status); assert.doesNotMatch(await reply.text(), /private/);
  }
});
