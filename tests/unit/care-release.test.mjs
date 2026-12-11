import assert from 'node:assert/strict';
import test from 'node:test';
import { releaseAmount, releaseToTechnician } from '../../src/server/payments/release.mjs';
const clock = () => Date.parse('2026-12-17T00:15:00Z');
function fixture() {
  const s = {
    payment_id: 'payment',
    expert_id: 'expert',
    gross: 25300,
    base: 20000,
    gst: true,
    destination: 'acct_Expert',
    intent: 'pi_Test',
    test_mode: true,
    blocked: null,
  };
  const confirmation = {
    payment_id: s.payment_id,
    amount: 22000,
    destination: s.destination,
    confirmed: true,
  };
  let existing = null;
  const calls = [],
    finished = [];
  const account = {
    id: s.destination,
    payouts_enabled: true,
    capabilities: { transfers: 'active' },
    metadata: { skycar_expert_id: s.expert_id },
  };
  const charge = {
    id: 'ch_Test',
    payment_intent: s.intent,
    status: 'succeeded',
    currency: 'aud',
    amount_captured: 25300,
    amount_refunded: 0,
    refunded: false,
    disputed: false,
    livemode: false,
  };
  const intent = {
    id: s.intent,
    status: 'succeeded',
    currency: 'aud',
    amount_received: 25300,
    livemode: false,
    metadata: { skycar_payment_id: s.payment_id },
    latest_charge: charge,
  };
  async function stripe(method, path, params, key) {
    calls.push({ method, path, params, key });
    if (path.startsWith('accounts/')) return account;
    if (path.startsWith('payment_intents/')) return intent;
    if (method === 'GET') return { object: 'list', data: existing ? [existing] : [], has_more: false };
    existing = {
      object: 'transfer',
      id: 'tr_Test',
      livemode: false,
      reversed: false,
      amount_reversed: 0,
      ...params,
    };
    return existing;
  }
  const opts = {
    s,
    confirmation,
    stripe,
    now: clock,
    prepare: async (ch, amount) =>
      Object.assign(s, {
        source_charge: ch,
        reserved_cents: amount,
        requested_at: s.requested_at ?? new Date(clock()).toISOString(),
      }),
    finish: async (id) => {
      finished.push(id);
    },
  };
  return { opts, s, account, charge, intent, confirmation, calls, finished };
}
test('release uses the selected technician’s price and GST, paid charge and verified destination', async () => {
  const f = fixture();
  assert.equal(releaseAmount({ ...f.s, gst: false }), 20000);
  assert.equal(await releaseToTechnician(f.opts), 'tr_Test');
  const send = f.calls.find((x) => x.method === 'POST');
  assert.deepEqual(send.params, {
    amount: 22000,
    currency: 'aud',
    destination: 'acct_Expert',
    source_transaction: 'ch_Test',
    transfer_group: 'care_release_payment',
    metadata: { skycar_payment_id: 'payment' },
  });
  assert.equal(send.key, 'care_release_payment');
  assert.deepEqual(f.finished, ['tr_Test']);
});
test('missing sign-offs, open issues, live payments, changed authorisation and unsafe charges block transfers', async () => {
  for (const [section, field, value] of [
    ['s', 'blocked', 'technician'],
    ['s', 'blocked', 'customer'],
    ['s', 'blocked', 'open_issue'],
    ['s', 'test_mode', false],
    ['confirmation', 'amount', 25300],
    ['confirmation', 'confirmed', false],
    ['confirmation', 'destination', 'acct_Other'],
    ['account', 'payouts_enabled', false],
    ['account', 'metadata', {}],
    ['intent', 'status', 'processing'],
    ['intent', 'amount_received', 1],
    ['charge', 'disputed', true],
    ['charge', 'amount_refunded', 1],
  ]) {
    const f = fixture();
    f[section][field] = value;
    await assert.rejects(releaseToTechnician(f.opts));
    assert.ok(!f.calls.some((x) => x.method === 'POST'), field);
  }
});
test('a lost transfer response reconciles to one verified Stripe transfer on retry', async () => {
  const f = fixture(),
    send = f.opts.stripe;
  f.opts.stripe = async (...args) => {
    const result = await send(...args);
    if (args[0] === 'POST') throw Error('lost response');
    return result;
  };
  await assert.rejects(releaseToTechnician(f.opts));
  assert.deepEqual(f.finished, []);
  f.opts.stripe = send;
  assert.equal(await releaseToTechnician(f.opts), 'tr_Test');
  assert.equal(f.calls.filter((x) => x.method === 'POST').length, 1);
});
test('expired idempotency window, provider failure and an issue on retry preserve the held payment', async () => {
  for (const mode of ['expired', 'failure', 'issue']) {
    const f = fixture();
    f.s.requested_at = '2026-12-15T23:00:00Z';
    f.s.source_charge = 'ch_Test';
    f.s.reserved_cents = 22000;
    if (mode === 'failure')
      f.opts.stripe = async () => {
        throw Error('Stripe unavailable');
      };
    if (mode === 'issue') f.s.blocked = 'open_issue';
    await assert.rejects(releaseToTechnician(f.opts));
    assert.deepEqual(f.finished, []);
    assert.ok(!f.calls.some((x) => x.method === 'POST'));
  }
});
