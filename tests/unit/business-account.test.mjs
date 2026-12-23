import test from 'node:test';
import assert from 'node:assert/strict';
import { readBusinessAccount } from '../../src/domain/business/account.mjs';
import { businessFault, createBusinessHandlers } from '../../src/server/business/account-http.mjs';

const valid = { kind: 'dealer', business_name: ' Example Motors ', abn: '51 824 753 556', contact_name: 'Sam Example', phone: '0400 000 000' };
const id = '11111111-1111-4111-8111-111111111111';
const request = (body, origin = 'https://skycar.test') => new Request('https://skycar.test/api', body === undefined ? {} : { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
function setup(enabled = true) {
  const calls = [];
  const record = name => async value => { calls.push([name, value]); return { status: 'ok' }; };
  return { calls, handlers: createBusinessHandlers({ enabled: () => enabled, read: record('read'), submit: record('submit'), list: record('list'), decide: record('decide') }, { logger: { info() {}, error() {} } }) };
}

test('business details are tidied and each problem names its field', () => {
  assert.deepEqual(readBusinessAccount(valid), { ...valid, business_name: 'Example Motors', abn: '51824753556' });
  for (const [field, value] of [['kind', 'bank'], ['kind', ''], ['business_name', ' '], ['abn', '1'], ['contact_name', ''], ['phone', 'call me']]) {
    assert.throws(() => readBusinessAccount({ ...valid, [field]: value }), error => Object.keys(error.fieldErrors).join() === field, field);
  }
  assert.throws(() => readBusinessAccount({ ...valid, status: 'approved' }));
});

test('switched off, nothing is read or written', async () => {
  const { calls, handlers } = setup(false);
  for (const [name, body] of [['read'], ['list'], ['submit', valid], ['decide', { id, revision: 1, decision: 'approved', details_verified: true }]]) {
    const response = await handlers[name](request(body));
    assert.equal(response.status, 403); assert.equal((await response.json()).error.code, 'BUSINESS_CLOSED');
  }
  assert.deepEqual(calls, []);
});

test('submissions are same-site and return field errors', async () => {
  const { calls, handlers } = setup();
  assert.equal((await handlers.submit(request(valid))).status, 200);
  assert.equal((await handlers.submit(request(valid, 'https://evil.test'))).status, 403);
  const bad = await handlers.submit(request({ ...valid, abn: '1' }));
  assert.equal(bad.status, 400); assert.ok((await bad.json()).error.fieldErrors.abn);
  assert.equal(calls.length, 1);
});

test('approval needs the checks ticked; declining needs a reason', async () => {
  for (const [body, status] of [
    [{ id, revision: 1, decision: 'approved', details_verified: true }, 200], [{ id, revision: 1, decision: 'approved' }, 400],
    [{ id, revision: 1, decision: 'declined', note: 'The ABN is cancelled' }, 200], [{ id, revision: 1, decision: 'declined', note: 'no' }, 400],
    [{ id, revision: 0, decision: 'approved', details_verified: true }, 400], [{ id: 'x', revision: 1, decision: 'approved', details_verified: true }, 400],
    [{ id, revision: 1, decision: 'pending' }, 400],
  ]) {
    const { calls, handlers } = setup();
    assert.equal((await handlers.decide(request(body))).status, status, JSON.stringify(body));
    assert.equal(calls.length, status === 200 ? 1 : 0);
  }
});

test('unknown database errors stay generic', () => {
  assert.equal(businessFault('relation "secret" does not exist').code, 'BUSINESS_UNAVAILABLE');
});
