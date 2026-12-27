import test from 'node:test';
import assert from 'node:assert/strict';
import { guestStatusHandler } from '../../src/server/care/guest-http.mjs';
import { findGuestIntake } from '../../src/server/care/guest-intake.mjs';
import { closeCheckout } from '../../src/server/payments/close-checkout.mjs';

const key = 'd35e8b9f-75a0-4d0d-8393-26527c451616', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const row = { id, stage: 'request_received', created_at: '2026-12-27T05:23:32Z' };
const ask = (headers = {}, photos = '1') => new Request(`http://localhost:3000/api/v1/care/guest-requests/status?photos=${photos}`, { method: 'POST', headers: { origin: 'http://localhost:3000', 'idempotency-key': key, ...headers } });
const handler = find => guestStatusHandler({ enabled: () => true, find, receiptHeaders: () => ({ 'Set-Cookie': 'opens=it' }) });

test('a phone that lost the answer gets its receipt and the cookie that opens the request', async () => {
  const response = await handler(async (gotKey, photos) => { assert.equal(gotKey, key); assert.equal(photos, 1); return row; })(ask());
  assert.equal(response.status, 200); assert.deepEqual((await response.json()).data, row); assert.equal(response.headers.get('set-cookie'), 'opens=it');
});
test('an unknown request says so and opens nothing', async () => {
  const response = await handler(async () => null)(ask());
  assert.deepEqual(await response.json(), { data: null }); assert.equal(response.headers.get('set-cookie'), null);
});
test('other sites and bad codes never reach the database', async () => {
  const never = handler(() => { throw new Error('must not be called'); });
  assert.equal((await never(ask({ origin: 'https://evil.example' }))).status, 403);
  assert.equal((await never(ask({ 'idempotency-key': '1' }))).status, 400);
  assert.equal((await never(ask({}, '37'))).status, 400);
});
test('a request whose photos are not all saved counts as not arrived, so it is sent again', async () => {
  const client = photo_count => ({ from: table => { const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: table === 'care_guest_requests' ? row : photo_count === null ? null : { photo_count }, error: null }) }; return query; } });
  assert.equal(await findGuestIntake({ client: client(null), key, photos: 2 }), null);
  assert.equal(await findGuestIntake({ client: client(1), key, photos: 2 }), null);
  assert.equal((await findGuestIntake({ client: client(2), key, photos: 2 })).id, id);
  assert.equal((await findGuestIntake({ client: client(null), key, photos: 0 })).id, id);
});
test('an earlier checkout that was already paid is recorded, and one that is unclear blocks a second payment', async () => {
  const session = changes => ({ object: 'checkout.session', id: 'cs_test_1', mode: 'payment', payment_status: 'unpaid', status: 'expired', metadata: { skycar_payment_id: key, skycar_journey_id: id }, payment_intent: 'pi_1', amount_total: 54300, currency: 'aud', ...changes });
  const close = changes => closeCheckout('cs_test_1', { expire: async () => {}, retrieve: async () => session(changes) });
  assert.equal(await close({}), null);
  assert.equal((await close({ status: 'complete', payment_status: 'paid' })).amountCents, 54300);
  await assert.rejects(close({ status: 'open' })); await assert.rejects(close({ status: 'complete' }));
});
