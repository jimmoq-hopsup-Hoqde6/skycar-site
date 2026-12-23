import test from 'node:test';
import assert from 'node:assert/strict';
import { isAbn, readTechnicianApplication } from '../../src/domain/technician/application.mjs';
import { applicationFault, createApplicationHandlers } from '../../src/server/technician/application-http.mjs';

const now = new Date('2026-12-23T14:00:00Z'); // Already 24 December in Adelaide.
const valid = { contact_name: ' Sam Example ', phone: '0400 000 000', abn: '51 824 753 556', business_name: 'Example Repairs', description: 'Mobile bumper repair',
  services: ['repair'], postcodes: ['5000', '5000', '5006'], insurer: 'Example Insurance', insurance_policy_number: 'PL-1', insurance_valid_until: '2099-12-31' };
const id = '11111111-1111-4111-8111-111111111111';
const request = (body, origin = 'https://skycar.test') => new Request('https://skycar.test/api', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
function setup() {
  const calls = [];
  const record = name => async value => { calls.push([name, value]); return { status: 'ok' }; };
  return { calls, handlers: createApplicationHandlers({ read: record('read'), submit: record('submit'), list: record('list'), decide: record('decide') }, { logger: { info() {}, error() {} } }) };
}

test('ABN check digits', () => {
  assert.ok(isAbn('51824753556'));
  for (const value of ['51824753557', '5182475355', '00000000000', '']) assert.equal(isAbn(value), false);
});

test('applications are tidied and each problem names its field', () => {
  const read = readTechnicianApplication(valid, now);
  assert.equal(read.contact_name, 'Sam Example'); assert.equal(read.abn, '51824753556'); assert.deepEqual(read.postcodes, ['5000', '5006']);
  for (const [field, value] of [['phone', 'call me'], ['abn', '1'], ['services', ['towing']], ['services', []], ['postcodes', ['500']], ['insurance_valid_until', '2026-12-23'], ['insurance_valid_until', '2099-02-30'], ['description', 'short']]) {
    assert.throws(() => readTechnicianApplication({ ...valid, [field]: value }, now), error => Object.keys(error.fieldErrors).join() === field, field);
  }
  readTechnicianApplication({ ...valid, insurance_valid_until: '2026-12-24' }, now);
  assert.throws(() => readTechnicianApplication({ ...valid, role: 'admin' }, now));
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
    [{ id, revision: 1, decision: 'declined', note: 'Insurance is missing' }, 200], [{ id, revision: 1, decision: 'declined', note: 'no' }, 400],
    [{ id, revision: 0, decision: 'approved', details_verified: true }, 400], [{ id: 'x', revision: 1, decision: 'approved', details_verified: true }, 400],
    [{ id, revision: 1, decision: 'pending' }, 400],
  ]) {
    const { calls, handlers } = setup();
    assert.equal((await handlers.decide(request(body))).status, status, JSON.stringify(body));
    assert.equal(calls.length, status === 200 ? 1 : 0);
  }
});

test('unknown database errors stay generic', () => {
  assert.equal(applicationFault('relation "secret" does not exist').code, 'APPLICATIONS_UNAVAILABLE');
});
