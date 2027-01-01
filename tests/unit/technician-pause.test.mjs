import assert from 'node:assert/strict';
import test from 'node:test';
import { readPauseCommand, readPauses } from '../../src/domain/operations/technician-pause.mjs';
import { createPauseHandlers } from '../../src/server/operations/technician-pauses-http.mjs';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', at = '2027-01-02T00:00:00Z';
const technician = { expert_id: id, business_name: 'Sample', paused: null, before: [], jobs: [{ request_id: id, customer: 'Sam', starts_at: at, state: 'scheduled' }] };

test('a pause needs a reason, undoing it does not', () => {
  assert.equal(readPauseCommand({ expert_id: id, paused: true, reason: ' Shouted. ' }).reason, 'Shouted.');
  assert.equal(readPauseCommand({ expert_id: id, paused: false }).reason, null);
  for (const wrong of [{ paused: true }, { paused: true, reason: ' ' }, { paused: false, reason: 'x y z' }, { paused: 'yes' }, { paused: false, expert_id: 'me' }])
    assert.throws(() => readPauseCommand({ expert_id: id, ...wrong }));
  assert.throws(() => readPauses([{ ...technician, jobs: [{ ...technician.jobs[0], state: 'strange' }] }]), 'a job that is not understood is never dropped silently');
});

test('the technician only hears yes or no, and a broken list is an error', async () => {
  const api = createPauseHandlers({ list: async () => null, set: async () => [technician], own: async () => ({ account: id, data: { paused: true, reason: 'secret' } }) });
  const own = await api.own(new Request('https://skycar.test/api/v1/technician/pause'));
  assert.deepEqual((await own.json()).data, { paused: true });
  assert.equal((await api.list(new Request('https://skycar.test/api/v1/operations/technician-pauses'))).status, 503);
  const post = body => api.set(new Request('https://skycar.test/api/v1/operations/technician-pauses', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://skycar.test' }, body: JSON.stringify(body) }));
  assert.equal((await post({ expert_id: id, paused: true })).status, 400);
  assert.equal((await (await post({ expert_id: id, paused: true, reason: 'Shouted.' })).json()).data.technicians[0].jobs.length, 1);
});
