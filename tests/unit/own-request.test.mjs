import assert from 'node:assert/strict';
import test from 'node:test';
import { ownRequest } from '../../src/server/care/own-request.mjs';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', me = 'me', other = 'other', created_at = '2027-01-12T03:00:00Z', guest = { id, created_at, idempotency_key: 'k' };
/** Just enough of the database client: every eq() has to match a row. */
const database = (tables, error = null) => ({ from: table => { const wanted = {}; const query = { select: () => query, eq: (key, value) => { wanted[key] = value; return query; },
  maybeSingle: async () => error ? { data: null, error } : { data: (tables[table] ?? []).find(row => Object.entries(wanted).every(([key, value]) => row[key] === value)) ?? null, error: null } }; return query; } });

test('a guest booking added to the Garage answers its owner without the cookie', async () => {
  const db = database({ care_guest_owners: [{ request_id: id, user_id: me, mine: true }] });
  assert.equal((await ownRequest(db, me, id, guest)).created_at, created_at);
  assert.equal(await ownRequest(db, other, id, guest), null);
});

test('a guest booking nobody added, or answered with "Not mine", stays closed', async () => {
  assert.equal(await ownRequest(database({}), me, id, guest), null);
  assert.equal(await ownRequest(database({ care_guest_owners: [{ request_id: id, user_id: me, mine: false }] }), me, id, guest), null);
});

test('a booking from the Garage answers only the account that sent it', async () => {
  const db = database({ care_requests: [{ id, customer_id: me, created_at }] });
  assert.equal((await ownRequest(db, me, id, null)).id, id);
  assert.equal(await ownRequest(db, other, id, null), null);
});

test('a database that does not answer is not "not found"', async () => {
  for (const row of [guest, null]) await assert.rejects(ownRequest(database({}, { message: 'down' }), me, id, row), { code: 'UNAVAILABLE' });
});
