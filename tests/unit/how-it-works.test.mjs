import test from 'node:test';
import assert from 'node:assert/strict';
import { FILM, filmResponse, howItWorksShown } from '../../src/server/films/how-it-works.mjs';

const storage = answer => () => ({ storage: { from(bucket) { assert.equal(bucket, FILM.bucket); return { async createSignedUrl(path, seconds) { assert.equal(path, FILM.path); assert.equal(seconds, 3600); return answer; } }; } } });
const never = () => { throw new Error('storage must not be asked'); };

test('only the test and demo sites show the film', () => {
  assert.deepEqual([{ SKYCAR_ENV: 'staging' }, { SKYCAR_ENV: 'demo' }].map(howItWorksShown), [true, true]);
  for (const env of [{}, { SKYCAR_ENV: '' }, { SKYCAR_ENV: 'production' }, { SKYCAR_ENV: 'Staging' }]) assert.equal(howItWorksShown(env), false);
});
test('a hidden film is not found and storage is never asked', async () => {
  for (const env of [{}, { SKYCAR_ENV: 'production' }]) assert.equal((await filmResponse({ env, client: never })).status, 404);
});
test('the player is sent to a short private link that nothing keeps', async () => {
  const reply = await filmResponse({ env: { SKYCAR_ENV: 'staging' }, client: storage({ data: { signedUrl: 'https://files.example/film?token=1' }, error: null }) });
  assert.equal(reply.status, 302); assert.equal(reply.headers.get('location'), 'https://files.example/film?token=1'); assert.equal(reply.headers.get('cache-control'), 'private, no-store');
});
test('trouble with storage is a plain "try again"', async t => {
  t.mock.method(console, 'error', () => {});
  const env = { SKYCAR_ENV: 'staging' };
  assert.equal((await filmResponse({ env, client: storage({ data: null, error: new Error('no') }) })).status, 503);
  assert.equal((await filmResponse({ env, client: never })).status, 503);
});
