// Quotes for anything that isn't a car (docs/OTHER_JOBS.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { guestHandler } from '../../src/server/care/guest-http.mjs';
import { saveGuestIntake } from '../../src/server/care/guest-intake.mjs';
import { jobTypesFor, readJobTypesCommand } from '../../src/domain/care/job-types.mjs';

const key = 'd35e8b9f-75a0-4d0d-8393-26527c451616', row = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', stage: 'request_received', created_at: '2026-12-29T00:00:00Z' };
const details = { name: 'Synthetic Tester', email: 'fixture@example.com', phone: '0400 000 000', suburb: 'Adelaide', postcode: '5000', vehicle: 'Caravan', service: 'repair', description: 'A long scratch along the side.', preferred_window: 'flexible', consent: true };
const send = async (extra, photos = 1) => {
  const form = new FormData(), calls = [];
  form.set('details', JSON.stringify({ ...details, ...extra }));
  for (let i = 0; i < photos; i++) form.append('photos', new File([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)])], 'a.jpg', { type: 'image/jpeg' }));
  const handler = guestHandler({ enabled: () => true, save: async (...args) => { calls.push(args); return row; } });
  const response = await handler(new Request('http://localhost:3000/api/v1/care/guest-requests', { method: 'POST', headers: { origin: 'http://localhost:3000', 'idempotency-key': key }, body: form }));
  return { status: response.status, calls };
};

test('a job that isn’t a car reaches the save step with its mark, and the mark is not stored as a detail', async () => {
  const { status, calls } = await send({ other: 'yes' });
  assert.equal(status, 201); assert.equal(calls[0].at(-1), true); assert.equal('other' in calls[0][1], false);
  assert.equal((await send({})).calls[0].at(-1), false);
});
test('it needs a photo, is always a repair and never comes with marked car damage', async () => {
  for (const [extra, photos] of [[{ other: 'yes' }, 0], [{ other: 'yes', service: 'cleaning' }, 1], [{ other: 'yes', estimate_areas: [] }, 1], [{ other: true }, 1]]) {
    const { status, calls } = await send(extra, photos);
    assert.equal(status, 400); assert.equal(calls.length, 0);
  }
});
test('it takes up to ten photos, and every other request without marked panels still takes three', async () => {
  const ten = await send({ other: 'yes' }, 10); assert.equal(ten.status, 201); assert.equal(ten.calls[0][3].length, 10);
  assert.equal((await send({ other: 'yes' }, 11)).status, 400);
  assert.equal((await send({}, 3)).status, 201); assert.equal((await send({}, 4)).status, 400);
});
test('the mark is saved before the photos, and without it the request does not count as received', async () => {
  const run = async (marked, other = true) => {
    const steps = [];
    const query = { update: value => { steps.push(value); return query; }, eq: () => query, select: async () => marked };
    const client = { rpc: async () => ({ data: row, error: null }), from: table => { steps.push(table); return query; }, storage: { from: () => ({}) } };
    const result = saveGuestIntake({ client, key, payload: details, fingerprint: 'f'.repeat(64), photos: [{}], other, store: async () => { steps.push('photos'); } });
    return { steps, result };
  };
  const good = await run({ data: [{ request_id: row.id }], error: null }); await good.result;
  assert.deepEqual(good.steps, ['care_job_dispatches', { needs: ['other'] }, 'photos']);
  for (const marked of [{ data: null, error: {} }, { data: [], error: null }]) { const bad = await run(marked); await assert.rejects(bad.result, /UNAVAILABLE/); assert.equal(bad.steps.includes('photos'), false); }
  const car = await run(null, false); await car.result; assert.deepEqual(car.steps, ['photos']);
});
test('repair technicians can tick it', () => {
  assert.ok(jobTypesFor(['repair']).some(type => type.id === 'other')); assert.ok(!jobTypesFor(['cleaning']).some(type => type.id === 'other'));
  assert.deepEqual(readJobTypesCommand({ job_types: ['other'] }), ['other']);
});
