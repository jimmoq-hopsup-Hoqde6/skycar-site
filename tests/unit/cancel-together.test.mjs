import test from 'node:test';
import assert from 'node:assert/strict';
import { agreedRefundsOn, CANCEL_REASONS, readCancelCommand, readCancelView } from '../../src/domain/care/cancel-together.mjs';

const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

test('refunds go out without staff only when switched on, and practice never touches real money', () => {
  const on = (AGREED_REFUNDS, STRIPE_SECRET_KEY) => agreedRefundsOn({ AGREED_REFUNDS, STRIPE_SECRET_KEY });
  for (const value of [undefined, '', 'off', 'true']) assert.equal(on(value, 'sk_test_x'), false);
  assert.equal(on('practice', 'sk_test_x'), true);
  for (const key of ['sk_live_x', 'rk_live_x', '', undefined]) assert.equal(on('practice', key), false);
  assert.equal(on('on', 'sk_live_x'), true);
});

test('only the exact commands are accepted, with a fixed reason', () => {
  for (const reason of Object.keys(CANCEL_REASONS)) assert.ok(readCancelCommand({ action: 'offer', id, reason }));
  for (const action of ['agree', 'end']) assert.ok(readCancelCommand({ action, id }));
  for (const bad of [null, [], {}, { action: 'offer', id }, { action: 'offer', id, reason: 'Call me on 0400 000 000' }, { action: 'offer', id, reason: 'toString' },
    { action: 'offer', id, reason: ['time'] }, { action: 'agree', id, reason: 'time' }, { action: 'agree', id: 'x' }, { action: 'refund', id }]) assert.throws(() => readCancelCommand(bad));
});

test('a page without the feature reads as off, and anything unknown is refused', () => {
  for (const off of [undefined, null]) assert.equal(readCancelView(off), null);
  const offer = { id, by: 'customer', reason: 'time', status: 'open' };
  for (const view of [{ possible: true, offer: null }, { possible: false, offer }]) assert.equal(readCancelView(view), view);
  for (const bad of [{}, { possible: true }, { possible: 'yes', offer: null }, ...[{ by: 'staff' }, { reason: 'other text' }, { status: 'maybe' }, { id: 'x' }].map(wrong => ({ possible: true, offer: { ...offer, ...wrong } }))]) assert.throws(() => readCancelView(bad));
});
