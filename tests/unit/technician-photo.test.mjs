import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAbn, readTechnicianCard, registrationNumber } from '../../src/domain/care/technician-card.mjs';
import { createTechnicianPhotoHandlers, photoFault } from '../../src/server/technician/photo-http.mjs';

const id = '9f3a21c7-1111-4111-8111-111111111111', jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]);
const card = { id, photo: id, business_name: 'Example Repairs', name: 'Sam Example', contractor: false, abn: '51824753556', insurer: 'Example Insurance', insured_until: '2027-09-30', insured: true, verified: true };
const send = (body, headers = {}) => new Request('https://skycar.test/api', { method: 'POST', duplex: 'half', headers: { origin: 'https://skycar.test', 'content-type': 'image/jpeg', ...headers }, body });
const json = body => send(JSON.stringify(body), { 'content-type': 'application/json' });
function setup() {
  const calls = [], record = name => async value => { calls.push([name, value]); return name === 'view' ? jpeg : {}; };
  return { calls, api: createTechnicianPhotoHandlers(Object.fromEntries(['state', 'save', 'view', 'list', 'decide'].map(name => [name, record(name)])), { logger: { info() {}, error() {} } }) };
}

test('the ID card is only verified with a photo and current insurance', () => {
  assert.equal(readTechnicianCard(card).verified, true);
  for (const change of [{ photo: null }, { insured: false }, { verified: 'yes' }]) assert.equal(readTechnicianCard({ ...card, ...change }).verified, false);
  for (const broken of [null, {}, { ...card, id: 'x' }, { ...card, insured_until: 'soon' }]) assert.equal(readTechnicianCard(broken), undefined);
  assert.equal(registrationNumber(id), 'SKY-9F3A-21C7');
  assert.equal(formatAbn(card.abn), '51 824 753 556');
});

test('only a same-site JPEG of a sensible size is saved', async () => {
  const { calls, api } = setup();
  assert.equal((await api.save(send(jpeg))).status, 200);
  assert.equal((await api.save(send(jpeg, { origin: 'https://evil.test' }))).status, 403);
  for (const [body, headers] of [[Buffer.alloc(300), {}], [jpeg.subarray(0, 50), {}], [Buffer.concat([jpeg, Buffer.alloc(900_000)]), {}], [jpeg, { 'content-type': 'image/png' }]]) assert.equal((await api.save(send(body, headers))).status, 400);
  assert.equal(calls.length, 1);
});

test('a photo is private, and unknown ids are refused', async () => {
  const { api } = setup(), get = new Request('https://skycar.test/api');
  const shown = await api.view(get, id);
  assert.equal(shown.headers.get('content-type'), 'image/jpeg'); assert.match(shown.headers.get('cache-control'), /no-store/);
  assert.equal((await api.view(get, '../secret')).status, 404);
});

test('approving needs the check ticked; declining needs a reason', async () => {
  for (const [body, status] of [[{ id, decision: 'approved', same_person: true }, 200], [{ id, decision: 'approved' }, 400], [{ id, decision: 'declined', note: 'Please face the camera.' }, 200],
    [{ id, decision: 'declined', note: 'no' }, 400], [{ id: 'x', decision: 'approved', same_person: true }, 400], [{ id, decision: 'pending' }, 400]]) {
    const { calls, api } = setup();
    assert.equal((await api.decide(json(body))).status, status, JSON.stringify(body)); assert.equal(calls.length, status === 200 ? 1 : 0);
  }
  assert.equal(photoFault('relation "secret"').code, 'PHOTO_UNAVAILABLE');
});
