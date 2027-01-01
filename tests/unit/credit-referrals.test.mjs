import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { cleanCode, readCredit, readReferrals, REFERRAL_CODE, REFERRAL_POINTS, showCode, OLD_REWARD_MIN_CENTS } from '../../src/domain/care/credit.mjs';
import { createReferralHandlers, referralFault } from '../../src/server/referrals/http.mjs';
import { referralsOn } from '../../src/server/referrals/settings.mjs';

const mine = { code: 'ABCD2345', friends_waiting: 1, friends_counted: 2,
  rewards: [{ state: 'ready', amount_cents: 2500, expires_at: '2027-12-01T00:00:00Z' }] };
const quiet = { logger: { info() {}, error() {} } };

test('the amounts pages show are the ones the database uses', () => {
  const sql = readFileSync('supabase/migrations/20270118090000_care_referral_amounts.sql', 'utf8');
  assert.ok(sql.includes(`, 2500, ${OLD_REWARD_MIN_CENTS}, 12, 10 $$`));
  // The reward bar comes in its own change.
  const bar = 'supabase/migrations/20270211100000_customer_rewards.sql';
  if (existsSync(bar)) assert.ok(readFileSync(bar, 'utf8').includes(`'friend_points', ${REFERRAL_POINTS},`));
});

test('codes can be typed any way, and are shown in two halves', () => {
  assert.equal(cleanCode(' abcd-2345 '), 'ABCD2345');
  assert.equal(showCode('ABCD2345'), 'ABCD-2345');
  for (const bad of ['', null, 'ABCD234', 'ABCD2340', 'ABCDO234']) assert.equal(REFERRAL_CODE.test(cleanCode(bad)), false);
});

test('credit is shown only when it adds up', () => {
  const credit = { total_cents: 40000, card_cents: 33000, credits: [{ id: 'x', kind: 'referral_friend', amount_cents: 2000 }, { id: 'y', kind: 'voucher', amount_cents: 5000 }] };
  assert.deepEqual(readCredit(credit).credits.map(item => item.label), ['Friend discount', 'Gift voucher']);
  assert.deepEqual(readCredit(credit).credits.map(item => item.id), [undefined, 'y'], 'only a voucher can be taken off');
  for (const bad of [null, undefined, { ...credit, credits: [] }, { ...credit, card_cents: 32000 }, { ...credit, credits: [{ kind: 'gold', amount_cents: 7000 }] }]) assert.equal(readCredit(bad), null);
});

test('inviting friends is off unless the reward bar is on', async () => {
  for (const CUSTOMER_REWARD of [undefined, '', 'true', 'ON']) assert.equal(referralsOn({ CUSTOMER_REWARD, REFERRALS: 'on' }), false);
  assert.equal(referralsOn({ CUSTOMER_REWARD: 'on' }), true);
  const calls = [];
  const handlers = createReferralHandlers({ enabled: () => false, load: async create => { calls.push(create); return mine; } }, quiet);
  assert.equal((await handlers.read(new Request('https://skycar.test/api'))).status, 404);
  assert.deepEqual(calls, []);
});

test('customers see their own rewards, and only make a code from Skycar', async () => {
  const calls = [];
  let answer = async () => mine;
  const handlers = createReferralHandlers({ enabled: () => true, load: create => { calls.push(create); return answer(); } }, quiet);
  const post = (body, headers = {}) => handlers.create(new Request('https://skycar.test/api', { method: 'POST', body, headers: { origin: 'https://skycar.test', 'content-type': 'application/json', ...headers } }));
  const read = await handlers.read(new Request('https://skycar.test/api'));
  assert.equal(read.status, 200);
  assert.equal(read.headers.get('vary'), 'Cookie');
  assert.deepEqual((await read.json()).data, readReferrals(mine));
  assert.equal((await post('{}')).status, 200);
  assert.equal((await post('{}', { origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await post('{"user":"someone"}')).status, 400);
  assert.deepEqual(calls, [false, true]);
  answer = async () => { throw referralFault('UNAUTHENTICATED'); };
  assert.equal((await handlers.read(new Request('https://skycar.test/api'))).status, 401);
  answer = async () => ({ ...mine, code: 'nope' });
  assert.equal((await handlers.read(new Request('https://skycar.test/api'))).status, 503);
});
