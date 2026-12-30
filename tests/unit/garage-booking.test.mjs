// A booking for a Garage car goes through the photo flow and is saved to the account (docs/ONE_BOOKING_FLOW.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { guestHandler, guestStatusHandler } from '../../src/server/care/guest-http.mjs';
import { findGarageIntake, garageCustomer, saveGarageIntake } from '../../src/server/care/garage-intake.mjs';
import { garageCarId, OTHER_CHOICE, SERVICE_CHOICES, withCar } from '../../src/domain/care/service-choices.ts';

const key = 'd35e8b9f-75a0-4d0d-8393-26527c451616', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', car = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', actor = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const row = { id, stage: 'request_received', created_at: '2026-12-30T00:00:00Z' };
const details = { name: 'Synthetic Tester', phone: '0400 000 000', suburb: 'Adelaide', postcode: '5000', vehicle: '2018 Toyota HiAce, white (van)', service: 'repair', description: 'Damage: left door (scratch).', preferred_window: 'flexible', consent: true };
const post = (deps, body) => guestHandler({ enabled: () => true, receiptHeaders: () => ({ 'Set-Cookie': 'opens=it' }), ...deps })(new Request('http://localhost:3000/api/v1/care/guest-requests', { method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) }));

test('a Garage booking needs no email and gets no guest cookie; every other booking still needs both', async () => {
  const calls = [], save = async (...args) => { calls.push(args); return row; };
  const response = await post({ save }, { ...details, vehicle_id: car.toUpperCase() });
  assert.equal(response.status, 201); assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(calls[0].at(-1), car); assert.equal('vehicle_id' in calls[0][1], false); assert.equal('email' in calls[0][1], false);
  assert.equal((await post({ save }, details)).status, 400);
  assert.equal((await post({ save }, { ...details, email: 'a@example.com' })).headers.get('set-cookie'), 'opens=it');
  for (const bad of [{ vehicle_id: 'x' }, { vehicle_id: null }, { vehicle_id: car, email: 'a@example.com' }, { vehicle_id: car, other: 'yes' }]) assert.equal((await post({ save }, { ...details, ...bad })).status, 400);
  assert.equal(calls.length, 2);
});

const session = ({ user = { id: actor }, authError = null, roles = ['customer'], submit = { data: { request: row }, error: null }, calls = [] } = {}) => ({
  auth: { getUser: async () => ({ data: { user }, error: authError }) },
  from: () => ({ select: () => ({ eq: async () => ({ data: roles.map(role => ({ role })), error: null }) }) }),
  rpc: async (...args) => { calls.push(args); return submit; },
});
const intake = (over = {}) => ({ actor, key, vehicleId: car, payload: details, photos: [{ hash: 'h' }], client: { storage: { from: name => name }, rpc: async () => ({ error: null }) }, session: session(), store: async () => {}, ...over });

test('it is saved as the customer’s own request, then the contact details, then the photos, all with one key', async () => {
  const calls = [], stored = [];
  const client = { storage: { from: name => name }, rpc: async (...args) => { calls.push(args); return { error: null }; } };
  assert.deepEqual(await saveGarageIntake(intake({ session: session({ calls }), client, store: async args => { assert.equal(calls.length, 2); stored.push(args); } })), row);
  assert.deepEqual(calls[0], ['care_submit_request', { p_key: key, p_payload: { vehicle_id: car, service: 'repair', description: details.description, preferred_window: 'flexible', postcode: '5000' } }]);
  assert.deepEqual(calls[1], ['care_journey_command', { p_action: 'update_details', p_id: id, p_actor: actor, p_guest_key: null, p_key: key, p_payload: { name: details.name, phone: details.phone, suburb: 'Adelaide', postcode: '5000' } }]);
  assert.equal(stored[0].kind, 'account'); assert.equal(stored[0].requestId, id);
});
test('someone else’s car saves nothing, and an unknown fault is never shown', async () => {
  const never = async () => { throw new Error('must not store'); };
  for (const [message, code] of [['NOT_FOUND', 'NOT_FOUND'], ['OUT_OF_AREA', 'OUT_OF_AREA'], ['secret detail', 'UNAVAILABLE']])
    await assert.rejects(saveGarageIntake(intake({ store: never, session: session({ submit: { data: null, error: { code: 'P0001', message } } }) })), error => error.code === code);
});
test('only a signed-in customer can book with a Garage car', async () => {
  assert.equal(await garageCustomer(session()), actor);
  await assert.rejects(garageCustomer(session({ user: null })), { code: 'UNAUTHENTICATED' });
  await assert.rejects(garageCustomer(session({ user: null, authError: { status: 503 } })), { code: 'UNAVAILABLE' });
  for (const roles of [[], ['technician'], ['customer', 'admin']]) await assert.rejects(garageCustomer(session({ roles })), { code: 'FORBIDDEN' });
});

test('a lost answer is found again only when the contact details and all photos arrived', async () => {
  const client = tables => ({ from: table => { const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: tables[table] ?? null, error: null }), single: async () => ({ data: tables[table], error: null }) }; return query; } });
  const all = { care_request_commands: { request_id: id }, care_journey_commands: { journey_id: id }, care_request_photo_sets: { photo_count: 4 }, care_requests: { id, created_at: row.created_at } };
  const find = (tables, photos = 4) => findGarageIntake({ client: client(tables), actor, key, photos });
  assert.deepEqual(await find(all), row);
  for (const table of ['care_request_commands', 'care_journey_commands', 'care_request_photo_sets']) assert.equal(await find({ ...all, [table]: null }), null, table);
  assert.equal(await find(all, 5), null);
  const ask = findAccount => guestStatusHandler({ enabled: () => true, find: async () => null, findAccount, receiptHeaders: () => ({ 'Set-Cookie': 'opens=it' }) })(new Request('http://localhost:3000/api/v1/care/guest-requests/status?photos=4', { method: 'POST', headers: { origin: 'http://localhost:3000', 'idempotency-key': key } }));
  const response = await ask(async () => row);
  assert.deepEqual((await response.json()).data, row); assert.equal(response.headers.get('set-cookie'), null);
  assert.deepEqual(await (await ask(async () => null)).json(), { data: null });
});

test('the chosen car stays in the address of every car service, and nothing else gets in', () => {
  for (const item of SERVICE_CHOICES) assert.equal(withCar(item.href, car), item.href === OTHER_CHOICE.href ? item.href : `${item.href}&car=${car}`);
  assert.equal(withCar('/care/start', car), `/care/start?car=${car}`);
  for (const bad of [undefined, '', 'x', `${car}&for=dent`, [car, car]]) { assert.equal(withCar('/care/start', bad), '/care/start'); assert.equal(garageCarId(bad), undefined); }
});
