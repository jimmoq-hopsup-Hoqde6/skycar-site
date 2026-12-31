import test from 'node:test';
import assert from 'node:assert/strict';
import { createMembershipHandlers, membershipFault } from '../../src/server/technician/membership-http.mjs';
import { readMembership, trialEndingSoon, trialProgress } from '../../src/domain/technician/membership.mjs';

const none = { jobs_sent: 0, jobs_quoted: 0, jobs_won: 0, value_cents: 0 };
const trial = { required: true, state: 'trial', started_at: '2027-01-01T00:00:00Z', trial_until: '2027-07-01T00:00:00Z', price_cents: 9900, results: none };
const expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('the warning shows in the last 60 days, only while the rule is on and they haven’t chosen to stay', () => {
  const at = value => Date.parse(value), late = at('2027-05-10T00:00:00Z');
  assert.equal(trialEndingSoon(trial, at('2027-04-20T00:00:00Z')), false);
  assert.equal(trialEndingSoon(trial, late), true);
  assert.equal(trialEndingSoon({ ...trial, state: 'staying' }, late), false);
  assert.equal(trialEndingSoon({ ...trial, required: false }, late), false);
});

test('the trial counts whole days left and never leaves 0 to 100 percent', () => {
  assert.deepEqual(trialProgress(trial, Date.parse('2027-01-01T00:00:00Z')), { daysLeft: 181, percent: 0 });
  assert.deepEqual(trialProgress(trial, Date.parse('2027-06-30T12:00:00Z')), { daysLeft: 1, percent: 100 });
  assert.deepEqual(trialProgress(trial, Date.parse('2027-08-01T00:00:00Z')), { daysLeft: 0, percent: 100 });
});

test('a membership that does not add up is refused', () => {
  assert.equal(readMembership(trial).state, 'trial');
  for (const bad of [null, { ...trial, state: 'gold' }, { ...trial, required: undefined }, { ...trial, trial_until: null }, { ...trial, price_cents: 0 }, { ...trial, results: { ...none, jobs_won: -1 } }])
    assert.throws(() => readMembership(bad));
});

test('technicians change only their own membership and staff only look, both from Skycar', async () => {
  const calls = [];
  const handlers = createMembershipHandlers({
    read: async () => ({ account, data: trial }),
    change: async (...args) => { calls.push(args); if (args[0] === 'stop') throw membershipFault('MEMBERSHIP_CHANGED'); return { account, data: trial }; },
    list: async () => [{ expert_id: expert, business_name: 'Synthetic', ...trial }],
  }, { logger: { info() {}, error() {} } });
  const post = (handler, body, headers = {}) => handler(new Request('https://skycar.test/api', { method: 'POST', body: JSON.stringify(body),
    headers: { origin: 'https://skycar.test', 'content-type': 'application/json', 'x-skycar-account': account, ...headers } }));
  const read = await handlers.read(new Request('https://skycar.test/api'));
  assert.equal(read.headers.get('x-skycar-account'), account);
  assert.equal((await post(handlers.change, { action: 'stay' })).status, 200);
  assert.equal((await post(handlers.change, { action: 'stop' })).status, 409);
  assert.equal((await post(handlers.change, { action: 'stay' }, { origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await post(handlers.change, { action: 'stay' }, { 'x-skycar-account': '' })).status, 400);
  for (const bad of [{ action: 'approve' }, { action: 'stay', expert_id: expert }, null]) assert.equal((await post(handlers.change, bad)).status, 400);
  assert.deepEqual(calls, [['stay', account], ['stop', account]]);
  assert.equal((await (await handlers.list(new Request('https://skycar.test/api'))).json()).data.technicians.length, 1);
});
