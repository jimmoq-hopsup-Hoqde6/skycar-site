import test from 'node:test';
import assert from 'node:assert/strict';
import { readProblemCommand, readProblemView } from '../../src/domain/care/work-problem.mjs';

const start = '2026-12-28T00:00:00.000Z', end = '2026-12-28T02:00:00.000Z';

test('each person can only do their own part of putting a problem right', () => {
  const commands = {
    technician: [{ action: 'offer_time', payload: { starts_at: start, ends_at: end } }, { action: 'finish_fix', payload: { note: 'Polished the edge again.' } }],
    customer: [{ action: 'accept_time', payload: { starts_at: start } }, { action: 'decline_time', payload: { starts_at: start } }, { action: 'withdraw_issue', payload: {} }],
    staff: [{ action: 'open_support', payload: {} }, { action: 'settle_support', payload: { note: 'Agreed to a second polish.' } }],
  };
  for (const [owner, list] of Object.entries(commands)) for (const command of list) for (const role of Object.keys(commands)) {
    if (role === owner) assert.deepEqual(readProblemCommand(command, role), command);
    else assert.throws(() => readProblemCommand(command, role), /Unsupported/, `${role} ${command.action}`);
  }
});

test('incomplete, extra or backwards details are refused', () => {
  for (const payload of [{}, { starts_at: start }, { starts_at: end, ends_at: start }, { starts_at: start, ends_at: start }, { starts_at: 'tomorrow', ends_at: end }, { starts_at: start, ends_at: end, price: 1 }]) {
    assert.throws(() => readProblemCommand({ action: 'offer_time', payload }, 'technician'), /Unsupported/);
  }
  assert.throws(() => readProblemCommand({ action: 'finish_fix', payload: { note: '  short  ' } }, 'technician'), /Unsupported/);
  assert.throws(() => readProblemCommand({ action: 'withdraw_issue', payload: {}, actor: 'someone' }, 'customer'), /Unsupported/);
  assert.throws(() => readProblemCommand(null, 'customer'), /Unsupported/);
});

test('a visit is only shown as offered or booked when it has a time', () => {
  const open = { round: 1, status: 'booked', details: 'The edge is rough.', starts_at: start, ends_at: end };
  assert.deepEqual(readProblemView({ open, last: null, visits: [] }), { open, last: null, confirmed_before: false, visits: [] });
  assert.equal(readProblemView({ open, last: null, confirmed_before: true, visits: [] }).confirmed_before, true);
  assert.deepEqual(readProblemView({ open: null, last: { outcome: 'fixed', note: 'Polished.' }, visits: [] }).last, { outcome: 'fixed', note: 'Polished.' });
  for (const status of ['time_offered', 'booked']) assert.throws(() => readProblemView({ open: { ...open, status, starts_at: null, ends_at: null }, last: null, visits: [] }), /Unsupported/);
  assert.throws(() => readProblemView({ open: { ...open, status: 'closed' }, last: null, visits: [] }), /Unsupported/);
  assert.throws(() => readProblemView({ open: null, last: { outcome: 'paid', note: null }, visits: [] }), /Unsupported/);
  assert.throws(() => readProblemView(undefined), /Unsupported/);
  const visits = [{ round: 1, before: 2, after: 0 }];
  assert.deepEqual(readProblemView({ open, last: null, visits }).visits, visits);
  for (const bad of [undefined, [{ round: 0, before: 1, after: 1 }], [{ round: 1, before: 4, after: 1 }], [{ round: 1, before: 1 }], [null]]) assert.throws(() => readProblemView({ open, last: null, visits: bad }), /Unsupported/);
});
