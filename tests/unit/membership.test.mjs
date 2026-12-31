import test from 'node:test';
import assert from 'node:assert/strict';
import { createMembershipHandlers, membershipFault } from '../../src/server/technician/membership-http.mjs';
import { freeMonthsUsed, membershipEndingSoon, readMembership, trialProgress } from '../../src/domain/technician/membership.mjs';

const none = { jobs_sent: 0, jobs_quoted: 0, jobs_won: 0, value_cents: 0 };
const free = { state: 'free', requested_at: null, joined_at: '2027-01-01T00:00:00Z', free_until: '2027-07-01T00:00:00Z', agreed_price_cents: null, price_cents: 9900, results: none, member_results: none };
const expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('the reminder shows only in the last 30 days, and not once they chose to stay', () => {
  const at = value => Date.parse(value);
  assert.equal(membershipEndingSoon(free, at('2027-05-01T00:00:00Z')), false);
  assert.equal(membershipEndingSoon(free, at('2027-06-10T00:00:00Z')), true);
  assert.equal(membershipEndingSoon({ ...free, agreed_price_cents: 9900 }, at('2027-06-10T00:00:00Z')), false);
  assert.equal(freeMonthsUsed(free, at('2027-07-01T00:00:00Z')), true);
  assert.equal(freeMonthsUsed({ ...free, free_until: null }), false);
});

test('the trial counts whole days left and never leaves 0 to 100 percent', () => {
  assert.deepEqual(trialProgress(free, Date.parse('2027-01-01T00:00:00Z')), { daysLeft: 181, percent: 0 });
  assert.deepEqual(trialProgress(free, Date.parse('2027-06-30T12:00:00Z')), { daysLeft: 1, percent: 100 });
  assert.deepEqual(trialProgress(free, Date.parse('2027-08-01T00:00:00Z')), { daysLeft: 0, percent: 100 });
});

test('a membership that does not add up is refused', () => {
  assert.equal(readMembership(free).state, 'free');
  for (const bad of [null, { ...free, state: 'gold' }, { ...free, free_until: null }, { ...free, price_cents: 0 }, { ...free, results: { ...none, jobs_won: -1 } }])
    assert.throws(() => readMembership(bad));
});

test('technicians change only their own membership and staff decide, both from Skycar', async () => {
  const calls = [];
  const handlers = createMembershipHandlers({
    read: async () => ({ account, data: free }),
    change: async (...args) => { calls.push(args); if (args[0] === 'keep') throw membershipFault('MEMBERSHIP_CHANGED'); return { account, data: free }; },
    list: async () => [{ expert_id: expert, business_name: 'Synthetic', ...free }],
    decide: async (...args) => { calls.push(args); },
  }, { logger: { info() {}, error() {} } });
  const post = (handler, body, headers = {}) => handler(new Request('https://skycar.test/api', { method: 'POST', body: JSON.stringify(body),
    headers: { origin: 'https://skycar.test', 'content-type': 'application/json', 'x-skycar-account': account, ...headers } }));
  const read = await handlers.read(new Request('https://skycar.test/api'));
  assert.equal(read.headers.get('x-skycar-account'), account);
  assert.equal((await post(handlers.change, { action: 'ask' })).status, 200);
  assert.equal((await post(handlers.change, { action: 'keep' })).status, 409);
  assert.equal((await post(handlers.change, { action: 'ask' }, { origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await post(handlers.change, { action: 'ask' }, { 'x-skycar-account': '' })).status, 400);
  for (const bad of [{ action: 'approve' }, { action: 'ask', expert_id: expert }, null]) assert.equal((await post(handlers.change, bad)).status, 400);
  assert.equal((await post(handlers.decide, { expert_id: expert, decision: 'approve' })).status, 200);
  for (const bad of [{ expert_id: 'x', decision: 'approve' }, { expert_id: expert, decision: 'ask' }]) assert.equal((await post(handlers.decide, bad)).status, 400);
  assert.deepEqual(calls, [['ask', account], ['keep', account], [expert, 'approve']]);
  assert.equal((await (await handlers.list(new Request('https://skycar.test/api'))).json()).data.memberships.length, 1);
});
