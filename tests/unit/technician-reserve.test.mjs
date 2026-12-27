import test from 'node:test';
import assert from 'node:assert/strict';
import { dollarsToCents, readReserve, reserveOn } from '../../src/domain/technician/reserve.mjs';
import { releasePayout } from '../../src/server/care/payout-release.mjs';
import { createReserveHandlers, reserveFault } from '../../src/server/technician/reserve-http.mjs';

const expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const reserve = { percent: 10, cap_cents: 100000, agreed_at: null, balance_cents: 0, open_jobs: 0, release_from: null, entries: [] };

test('the reserve is off by default, and practice never touches real money', () => {
  const on = (TECHNICIAN_RESERVE, STRIPE_SECRET_KEY) => reserveOn({ TECHNICIAN_RESERVE, STRIPE_SECRET_KEY });
  assert.equal(on(undefined, 'sk_test_x'), false);
  assert.equal(on('true', 'sk_test_x'), false);
  assert.equal(on('practice', 'sk_test_x'), true);
  assert.equal(on('practice', 'sk_live_x'), false);
  assert.equal(on('practice'), false);
  assert.equal(on('on', 'sk_live_x'), true);
});

test('dollars are read exactly', () => {
  assert.deepEqual(['45.50', '$1,000', '0.1', '29.99'].map(dollarsToCents), [4550, 100000, 10, 2999]);
  for (const bad of ['', '0', '-5', '1.234', 'ten']) assert.equal(dollarsToCents(bad), null);
});

const payout = overrides => {
  const sent = [], recorded = [];
  return { sent, recorded, deps: {
    prepare: async () => ({ blocked: null, payout_id: 'po-1', status: 'pending', amount_cents: 60000, stripe_account_id: 'acct_1', stripe_payment_intent_id: 'pi_1' }),
    funding: async () => ({ card_cents: 76000, refusals: 0 }),
    claim: async () => ({ outcome: 'claimed', claim_token: 't', reconcile: false, may_send: true }),
    keepBack: async () => 6000, findTransfer: async () => null,
    retrievePaymentIntent: async () => ({ status: 'succeeded', latest_charge: 'ch_1' }),
    createTransfer: async input => { sent.push(input.amountCents); return { id: 'tr_1' }; },
    recordAttempt: async (_id, _token, _transfer, outcome) => { recorded.push(outcome); return outcome === 'transferred' ? outcome : 'pending'; },
    isDefinitiveFailure: () => false, ...overrides } };
};

test('a $600 payout sends $540 and keeps $60', async () => {
  const { deps, sent } = payout();
  assert.equal(await releasePayout(deps, 'j'), 'transferred');
  assert.deepEqual(sent, [54000]);
});

test('nothing is sent when the part to keep is unknown or impossible', async () => {
  for (const keepBack of [async () => { throw new Error('down'); }, async () => null, async () => -1, async () => 60000]) {
    const { deps, sent, recorded } = payout({ keepBack });
    assert.equal(await releasePayout(deps, 'j'), 'pending');
    assert.deepEqual([sent, recorded], [[], ['not_sent']]);
  }
});

test('an earlier transfer is found before anything is kept', async () => {
  let asked = 0;
  const { deps, sent } = payout({ claim: async () => ({ outcome: 'claimed', claim_token: 't', reconcile: true, may_send: true }), findTransfer: async () => ({ id: 'tr_0' }), keepBack: async () => { asked++; return 0; } });
  assert.equal(await releasePayout(deps, 'j'), 'transferred');
  assert.deepEqual([asked, sent], [0, []]);
});

test('a reserve that does not add up is refused', () => {
  assert.equal(readReserve(reserve).cap_cents, 100000);
  for (const bad of [null, { ...reserve, percent: -1 }, { ...reserve, release_from: 'soon' }, { ...reserve, entries: [{ kind: 'gift', amount_cents: 1, at: '2027-01-01', note: null }] }])
    assert.throws(() => readReserve(bad));
});

test('technicians agree only while it is on, and staff record payments', async () => {
  const calls = [];
  let on = true;
  const handlers = createReserveHandlers({
    on: () => on, read: async () => ({ account, data: reserve }), agree: async (...args) => { calls.push(args); return { account, data: reserve }; },
    list: async () => [{ expert_id: expert, business_name: 'Synthetic', jobs: [], ...reserve }],
    move: async body => { calls.push(body.kind); if (body.kind === 'released') throw reserveFault('RESERVE_STILL_NEEDED'); },
  }, { logger: { info() {}, error() {} } });
  const post = async (handler, body, headers = {}) => (await handler(new Request('https://skycar.test/api', { method: 'POST', body: JSON.stringify(body),
    headers: { origin: 'https://skycar.test', 'content-type': 'application/json', 'x-skycar-account': account, ...headers } }))).status;
  assert.equal(await post(handlers.agree, { agree: true }), 200);
  assert.equal(await post(handlers.agree, { agree: false }), 400);
  assert.equal(await post(handlers.agree, { agree: true }, { 'x-skycar-account': '' }), 400);
  assert.equal(await post(handlers.agree, { agree: true }, { origin: 'https://elsewhere.test' }), 403);
  on = false;
  assert.equal(await post(handlers.agree, { agree: true }), 400);
  const use = { id: account, expert_id: expert, kind: 'used', amount_cents: 5000, journey_id: account, note: 'Redone by another studio' };
  assert.equal(await post(handlers.move, use), 200);
  assert.equal(await post(handlers.move, { ...use, kind: 'released', journey_id: null }), 409);
  for (const bad of [{ ...use, journey_id: null }, { ...use, kind: 'released' }, { ...use, amount_cents: 0 }, { ...use, amount_cents: 1.5 }, { ...use, id: 'x' }])
    assert.equal(await post(handlers.move, bad), 400);
  assert.deepEqual(calls, [[account], 'used', 'released']);
});
