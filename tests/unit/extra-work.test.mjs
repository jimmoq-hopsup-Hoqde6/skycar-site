import test from 'node:test';
import assert from 'node:assert/strict';
import { readExtraWorkCommand, readExtraWorkView } from '../../src/domain/care/extra-work.mjs';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const send = { action: 'send', id, description: 'The dent runs into the rear door.', price_cents: 10000 };
const item = { id, description: send.description, total_price_cents: 12650, status: 'sent', payment_status: 'none', created_at: '2027-01-09T00:00:00Z', paid_at: null };

test('each person can only do their own part of extra work', () => {
  const allowed = {
    technician: [send, { action: 'withdraw', id }],
    customer: [{ action: 'pay', id }, { action: 'decline', id }],
    staff: [{ action: 'refund', id, reason: 'The work was not done.' }, { action: 'check_refund', id }, { action: 'release_payout', id }],
  };
  for (const [role, commands] of Object.entries(allowed)) for (const command of commands) {
    assert.equal(readExtraWorkCommand(command, role), command);
    for (const other of Object.keys(allowed)) if (other !== role) assert.throws(() => readExtraWorkCommand(command, other), `${other} must not ${command.action}`);
  }
});

test('a price can never come from the customer, and unclear requests are refused', () => {
  assert.throws(() => readExtraWorkCommand({ action: 'pay', id, price_cents: 1 }, 'customer'));
  for (const bad of [null, [], {}, { action: 'toString', id }, { action: 'withdraw', id: 'x' }, { ...send, description: 'Short   ' }, { ...send, price_cents: 0 },
    { ...send, price_cents: 10.5 }, { ...send, price_cents: '10000' }, { ...send, total_price_cents: 1 }, { action: 'send', id, price_cents: 10000 }]) assert.throws(() => readExtraWorkCommand(bad, 'technician'));
  assert.throws(() => readExtraWorkCommand({ action: 'refund', id, reason: 'No' }, 'staff'));
});

test('extra work that does not add up is never shown', () => {
  assert.equal(readExtraWorkView({ enabled: true, items: [item] }).items.length, 1);
  for (const bad of [null, { items: [] }, { enabled: 'yes', items: [] }, { enabled: true, items: [{ ...item, status: 'maybe' }] }, { enabled: true, items: [{ ...item, payment_status: 'paid' }] },
    { enabled: true, items: [{ ...item, total_price_cents: 0 }] }, { enabled: true, items: [{ ...item, paid_at: 'soon' }] }, { enabled: true, items: [{ ...item, payout_status: 'lost' }] }]) assert.throws(() => readExtraWorkView(bad));
});
