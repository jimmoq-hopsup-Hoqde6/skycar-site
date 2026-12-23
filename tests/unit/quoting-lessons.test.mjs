import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonsHandler } from '../../src/server/quoting/lessons-http.mjs';

const key = 'k'.repeat(32), cursor = 'a'.repeat(32);
const quiet = { logger: { info() {}, error() {} } };
function setup({ data = [], error = null, serviceKey = key } = {}) {
  const calls = [];
  const get = lessonsHandler({ key: serviceKey, connect: () => ({ rpc: async (...args) => { calls.push(args); return { data, error }; } }) }, quiet);
  return { calls, ask: (query = '', authorization = `Bearer ${key}`) => get(new Request(`https://app.test/api/v1/quoting/lessons${query}`, { headers: { authorization } })) };
}

test('only the service key opens the learning data', async () => {
  for (const [serviceKey, authorization] of [[key, ''], [key, 'Bearer wrong'], [key, key], [undefined, 'Bearer undefined'], ['', 'Bearer '], ['short', 'Bearer short']]) {
    const { ask, calls } = setup({ serviceKey });
    assert.equal((await ask('', authorization)).status, 401);
    assert.equal(calls.length, 0);
  }
});

test('pages follow on from the last record', async () => {
  const full = Array.from({ length: 200 }, (_, n) => ({ lesson_id: n.toString(16).padStart(32, '0') }));
  const first = setup({ data: full }), body = await (await first.ask()).json();
  assert.equal(body.data.next, full.at(-1).lesson_id);
  assert.deepEqual(first.calls, [['care_quoting_lessons', { p_after: null, p_limit: 200 }]]);
  const last = setup({ data: full.slice(0, 3) }), response = await last.ask(`?after=${cursor}`);
  assert.equal((await response.json()).data.next, null);
  assert.equal(last.calls[0][1].p_after, cursor);
  assert.match(response.headers.get('cache-control'), /no-store/);
});

test('bad cursors and database failures give nothing away', async () => {
  for (const query of ['?after=1', `?after=${cursor}&after=${cursor}`, '?id=1']) assert.equal((await setup().ask(query)).status, 400);
  const failed = await setup({ error: { message: 'secret detail' } }).ask();
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /secret/);
});
