import test from 'node:test';
import assert from 'node:assert/strict';
import { instantPayoutsOn, readInstantPayouts } from '../../src/domain/technician/instant-payout.mjs';
import { instantBalance, instantDestination, instantView, sendInstant, settleInstant } from '../../src/server/care/instant-payout.mjs';
import { isDefinitiveStripeFailure } from '../../src/server/care/refund-flow.mjs';

const card = { id: 'card_1', object: 'card', currency: 'aud', last4: '4242', available_payout_methods: ['standard', 'instant'] };
const bank = { id: 'ba_1', object: 'bank_account', currency: 'aud', last4: '3456', available_payout_methods: ['standard'], default_for_currency: true };
const refused = Object.assign(new Error('refused'), { status: 400 });
const tap = { id: 'tap-1', gross_cents: 120000, fee_cents: 1200 };

// A small model of the database and Stripe.
function world(overrides = {}) {
  const rows = new Map(), calls = [], stripe = { payouts: [], fees: [] };
  const deps = {
    account: 'acct_1', now: () => Date.now(), log: () => calls.push('due'),
    open: async () => [...rows.values()].filter(row => row.status === 'sending' || (row.status === 'sent' && row.fee_cents > 0 && !row.fee)),
    recent: async () => [...rows.values()].filter(row => row.status !== 'not_sent').map(({ id, status }) => ({ id, status })),
    terms: async gross => ({ kind: 'paid', fee_cents: Math.round(gross * 0.01), top: false }),
    start: async input => { if (rows.has(input.id)) return rows.get(input.id).status; rows.set(input.id, { ...input, status: 'sending', created_at: new Date().toISOString() }); return 'new'; },
    record: async (id, payout) => { const row = rows.get(id); if (row.status === 'sending') row.status = payout ? 'sent' : 'not_sent'; return row.status; },
    feeCollected: async (id, payment) => { rows.get(id).fee = payment; },
    balance: async () => ({ instant_available: [{ currency: 'aud', amount: 120000 - stripe.payouts.length * 118800 - stripe.fees.length * 1200 }] }),
    destinations: async () => [bank, card],
    createPayout: async input => { calls.push(['payout', input.amount_cents, input.destination]); const made = { id: 'po_1', for: input.id }; stripe.payouts.push(made); return made; },
    findPayout: async row => stripe.payouts.find(item => item.for === row.id) ?? null,
    chargeFee: async row => { calls.push(['fee', row.fee_cents]); const made = { id: 'py_1', status: 'succeeded', for: row.id }; stripe.fees.push(made); return made; },
    findFee: async row => stripe.fees.find(item => item.for === row.id) ?? null,
    isDefinitiveFailure: isDefinitiveStripeFailure, ...overrides,
  };
  return { deps, rows, calls, stripe };
}

test('the setting is off unless it is switched on, and practice needs test keys', () => {
  assert.equal(instantPayoutsOn({}), false);
  assert.equal(instantPayoutsOn({ INSTANT_PAYOUTS: 'true' }), false);
  assert.equal(instantPayoutsOn({ INSTANT_PAYOUTS: 'practice', STRIPE_SECRET_KEY: 'sk_live_1' }), false);
  assert.equal(instantPayoutsOn({ INSTANT_PAYOUTS: 'practice', STRIPE_SECRET_KEY: 'sk_test_1' }), true);
  assert.equal(instantPayoutsOn({ INSTANT_PAYOUTS: 'on' }), true);
});

test('only Australian dollars and destinations Stripe can pay instantly count', () => {
  assert.equal(instantDestination([bank, card]), card);
  assert.equal(instantDestination([bank, { ...card, currency: 'usd' }]), null);
  const instantBank = { ...bank, available_payout_methods: ['instant'] };
  assert.equal(instantDestination([card, instantBank]), instantBank, 'their usual account comes first');
  assert.equal(instantBalance({ available: [] }), null);
  assert.equal(instantBalance({ instant_available: [{ currency: 'usd', amount: 5 }] }), 0);
  assert.equal(instantBalance({ instant_available: [{ currency: 'aud', amount: 5000000 }] }), 999900, 'Stripe’s most for one payout');
});

test('what the technician sees: nothing to pay, no card, not offered, or an offer', async () => {
  const state = async overrides => (await instantView(world(overrides).deps)).state;
  assert.equal(await state({}), 'ready');
  assert.equal(await state({ destinations: async () => [bank] }), 'no_destination');
  assert.equal(await state({ balance: async () => ({}) }), 'not_available');
  assert.equal(await state({ balance: async () => ({ instant_available: [{ currency: 'aud', amount: 50 }] }) }), 'empty', 'the fee would leave less than Stripe’s minimum');
});

test('the payout goes first and the fee after it', async () => {
  const { deps, rows, calls } = world();
  assert.equal(await sendInstant(deps, tap), 'sent');
  assert.deepEqual(calls, [['payout', 118800, 'card_1'], ['fee', 1200]]);
  assert.equal(rows.get(tap.id).fee, 'py_1');
  // The same tap again, for example after a lost connection.
  assert.equal(await sendInstant(deps, tap), 'sent');
  assert.equal(calls.length, 2);
});

test('a free one takes no fee', async () => {
  const { deps, calls } = world({ terms: async () => ({ kind: 'free', fee_cents: 0, top: true }) });
  assert.equal(await sendInstant(deps, { ...tap, fee_cents: 0 }), 'sent');
  assert.deepEqual(calls, [['payout', 120000, 'card_1']]);
});

test('nothing is sent when the amount or fee is not what they saw', async () => {
  for (const wrong of [{ gross_cents: 100000 }, { fee_cents: 0 }]) {
    const { deps, calls } = world();
    assert.equal(await sendInstant(deps, { ...tap, ...wrong }), 'changed');
    assert.deepEqual(calls, []);
  }
});

test('Stripe refusing costs nothing, and is remembered for the same tap', async () => {
  const { deps, calls, rows } = world({ createPayout: async () => { throw refused; } });
  assert.equal(await sendInstant(deps, tap), 'not_sent');
  assert.equal(rows.get(tap.id).status, 'not_sent');
  assert.equal(await sendInstant(deps, tap), 'not_sent');
  assert.deepEqual(calls, []);
});

test('an unknown answer is settled by asking Stripe, never by sending again', async () => {
  // It did go through: found later, and the fee is taken then.
  const reached = world();
  const create = reached.deps.createPayout;
  reached.deps.createPayout = async input => { await create(input); throw new Error('timeout'); };
  assert.equal(await sendInstant(reached.deps, tap), 'sending');
  assert.equal(await sendInstant(reached.deps, { ...tap, id: 'tap-2' }), 'sending', 'no second payout meanwhile');
  await settleInstant(reached.deps);
  assert.equal(reached.rows.get(tap.id).status, 'sent');
  assert.deepEqual(reached.calls, [['payout', 118800, 'card_1'], ['fee', 1200]]);

  // It didn't: only believed once enough time has passed, and not while Stripe can't be asked.
  const lost = world({ createPayout: async () => { throw new Error('timeout'); } });
  await sendInstant(lost.deps, tap);
  await settleInstant(lost.deps);
  assert.equal(lost.rows.get(tap.id).status, 'sending');
  lost.deps.now = () => Date.now() + 11 * 60000;
  const find = lost.deps.findPayout;
  lost.deps.findPayout = async () => { throw new Error('down'); };
  await settleInstant(lost.deps);
  assert.equal(lost.rows.get(tap.id).status, 'sending');
  lost.deps.findPayout = find;
  await settleInstant(lost.deps);
  assert.equal(lost.rows.get(tap.id).status, 'not_sent');
  assert.deepEqual(lost.calls, []);
});

test('a fee that could not be taken is collected once later', async () => {
  const { deps, rows, calls, stripe } = world();
  const charge = deps.chargeFee;
  deps.chargeFee = async row => { await charge(row); throw new Error('timeout'); };
  assert.equal(await sendInstant(deps, tap), 'sent', 'the technician still has their money');
  assert.equal(rows.get(tap.id).fee, undefined);
  await settleInstant(deps);
  assert.equal(rows.get(tap.id).fee, 'py_1');
  assert.equal(stripe.fees.length, 1);
  assert.deepEqual(calls, [['payout', 118800, 'card_1'], ['fee', 1200], 'due']);
});

test('the page refuses an answer it does not understand', () => {
  const good = { on: true, state: 'ready', top: false, fee_percent: 1, offer: { gross_cents: 120000, fee_cents: 1200, kind: 'paid', to: { type: 'card', last4: '4242' } }, recent: [] };
  assert.deepEqual(readInstantPayouts(good), good);
  assert.deepEqual(readInstantPayouts({ on: false }), { on: false });
  for (const bad of [{}, { ...good, offer: null }, { ...good, state: 'empty' }, { ...good, offer: { ...good.offer, fee_cents: 120000 } }]) assert.throws(() => readInstantPayouts(bad));
});
