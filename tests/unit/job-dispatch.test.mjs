import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchJobs } from '../../src/server/care/job-dispatch.mjs';
import { pickRequestPhotos } from '../../src/features/quoting/photo-handoff.ts';

function fakeDb({ due = [], broken = [] } = {}) {
  const ran = [];
  return { ran, rpc: async (name, args) => {
    if (name === 'care_due_job_dispatches') return due instanceof Error ? { data: null, error: due } : { data: due, error: null };
    ran.push(args.p_id);
    return broken.includes(args.p_id) ? { data: null, error: { code: '42883' } } : { data: { status: 'sent', asked: 4, added: 4 }, error: null };
  } };
}

test('a new job is sent first, then any still waiting, each once', async () => {
  const db = fakeDb({ due: ['old', 'new'] });
  assert.deepEqual(await dispatchJobs({ db, id: 'new' }), { ran: 2, invited: 8, failed: 0 });
  assert.deepEqual(db.ran, ['new', 'old']);
});

test('a failure never throws and never stops the other jobs', async t => {
  t.mock.method(console, 'error', () => {});
  const db = fakeDb({ due: ['bad', 'good'], broken: ['bad'] });
  assert.deepEqual(await dispatchJobs({ db }), { ran: 1, invited: 4, failed: 1 });
  assert.equal((await dispatchJobs({ db: fakeDb({ due: new Error('missing') }), id: 'x' })).ran, 1);
});

test('request photos cover every damaged area before repeating one', () => {
  assert.deepEqual(pickRequestPhotos([['a1', 'a2', 'a3'], ['b1']]), ['a1', 'b1', 'a2']);
  assert.deepEqual(pickRequestPhotos([['a1'], ['b1'], ['c1'], ['d1']]), ['a1', 'b1', 'c1']);
  assert.deepEqual(pickRequestPhotos([]), []);
});
