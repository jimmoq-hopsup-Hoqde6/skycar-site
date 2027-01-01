// A booking sent without an account and the Garage of the person who sent it (docs/GUEST_GARAGE.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { guestHandler } from '../../src/server/care/guest-http.mjs';
import { saveGuestIntake } from '../../src/server/care/guest-intake.mjs';
import { answerGuestBooking, matchingCar, samePhone } from '../../src/server/garage/guest-bookings.mjs';

const key = 'd35e8b9f-75a0-4d0d-8393-26527c451616', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', userId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', saved = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const row = { id, stage: 'request_received', created_at: '2026-12-30T00:00:00Z' };
const car = { make: 'Mercedes-Benz', model: 'GLC', variant: null, year: 2015, year_to: 2019, registration: 'TEST123', registration_state: 'SA', body_style: 'suv', colour: 'white' };
const details = { name: 'Synthetic Tester', email: 'a@example.com', phone: '0400 000 000', suburb: 'Adelaide', postcode: '5000', vehicle: '2015–2019 Mercedes-Benz GLC, white (SUV)', service: 'repair', description: 'Damage: left door (scratch).', preferred_window: 'flexible', consent: true };

test('the scanned car travels beside the request, never in it, and a bad one never stops a booking', async () => {
  const calls = [], handler = guestHandler({ enabled: () => true, save: async (...args) => { calls.push(args); return row; } });
  const send = async extra => (await handler(new Request('http://localhost:3000/api/v1/care/guest-requests', { method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify({ ...details, ...extra }) }))).status;
  assert.equal(await send({ car }), 201);
  assert.deepEqual(calls[0].at(-1), car); assert.equal(calls[0].at(-2), undefined);
  assert.equal(JSON.stringify(calls[0][1]).includes('TEST123'), false, 'technicians read the request');
  for (const bad of [{ car: { make: 'x' } }, { car: 'x' }, { car: { ...car, owner_id: userId } }, {}]) assert.equal(await send(bad), 201);
  assert.equal(await send({ car, vehicle_id: saved, email: undefined }), 201); assert.equal(calls.at(-1).at(-1), saved, 'a Garage booking already has its car');
  for (const call of calls.slice(1, 5)) assert.equal(call.at(-1), false);
});
test('a car that can’t be kept doesn’t lose the booking', async t => {
  t.mock.method(console, 'error', () => {});
  const names = [], client = { storage: { from: name => name }, rpc: async name => { names.push(name); return name === 'care_submit_guest_request' ? { data: row, error: null } : { data: null, error: { message: 'down' } }; } };
  let stored = 0;
  assert.deepEqual(await saveGuestIntake({ client, key, payload: details, fingerprint: 'f', photos: [], car, store: async () => { stored++; } }), row);
  assert.deepEqual([names, stored], [['care_submit_guest_request', 'care_keep_guest_car'], 1]);
});
test('a car is matched by its plate, or without one by make, model and years', () => {
  const own = { id: saved, ...car };
  assert.equal(matchingCar([own], { ...car, registration: 'test 123', registration_state: null }), own);
  assert.equal(matchingCar([own], { ...car, registration: 'OTHER1' }), undefined);
  assert.equal(matchingCar([own], { ...car, registration: null }), undefined, 'the same model isn’t always the same car');
  const plain = { ...own, registration: null }; assert.equal(matchingCar([plain], { ...car, make: 'mercedes-benz', registration: null }), plain);
  assert.equal(matchingCar([plain], { ...car, registration: null, year: 2016 }), undefined);
});

test('from another phone the number on the booking is needed, however it is written', async () => {
  const trusted = data => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error: null }) }) }) }) }), booking = { payload: details };
  for (const phone of ['0400000000', '0400 000 000', '+61 400 000 000', '61400000000']) assert.equal(await samePhone(trusted(booking), id, phone), true, phone);
  for (const phone of [undefined, '', '000', '0400000001', 400000000]) assert.equal(await samePhone(trusted(booking), id, phone), false, String(phone));
  assert.equal(await samePhone(trusted(null), id, '0400000000'), false);
  assert.equal(await samePhone(trusted({ payload: {} }), id, ''), false);
});

const setup = ({ waiting = [{ id, vehicle: 'GLC', car }], added = [], cars = [], answer = {} } = {}) => {
  const calls = [];
  const query = { select: () => query, eq: () => query, is: () => query, limit: async () => ({ data: cars, error: null }) };
  return { calls, run: mine => answerGuestBooking({
    session: { from: () => query, rpc: async (name, args) => { calls.push([name, args]); return { data: { id: saved }, error: null }; } },
    trusted: { rpc: async (name, args) => { if (name === 'care_guest_bookings') return { data: { waiting, added }, error: null }; calls.push([name, args]); return { data: null, error: null, ...answer }; } },
    userId, id, mine, requestId: key }) };
};
test('adding a booking adds its car once, as the customer, then the booking', async () => {
  const { calls, run } = setup(); await run(true);
  assert.deepEqual(calls, [['garage_mutate_vehicle', { p_command: 'create', p_vehicle_id: null, p_payload: car, p_key: id, p_request_id: key }],
    ['care_answer_guest_booking', { p_user: userId, p_request: id, p_mine: true, p_vehicle: saved }]]);
  const same = setup({ cars: [{ ...car, id: saved }] }); await same.run(true); assert.deepEqual(same.calls.map(([name]) => name), ['care_answer_guest_booking']); assert.equal(same.calls[0][1].p_vehicle, saved);
  const plain = setup({ waiting: [{ id, vehicle: 'White SUV', car: null }] }); await plain.run(true); assert.equal(plain.calls[0][1].p_vehicle, null);
  const again = setup({ waiting: [], added: [{ id }] }); await again.run(true); assert.deepEqual(again.calls, []);
});
test('"not mine" adds nothing, and someone else’s booking is refused without a hint', async () => {
  const no = setup(); await no.run(false); assert.deepEqual(no.calls, [['care_answer_guest_booking', { p_user: userId, p_request: id, p_mine: false, p_vehicle: null }]]);
  const other = setup({ waiting: [], answer: { error: { code: 'P0001', message: 'NOT_FOUND' } } }); await assert.rejects(other.run(true), { code: 'NOT_FOUND' }); assert.deepEqual(other.calls.map(([name]) => name), ['care_answer_guest_booking']);
  await assert.rejects(setup({ answer: { error: { code: 'XX000', message: 'secret detail' } } }).run(true), { code: 'UNAVAILABLE' });
});
