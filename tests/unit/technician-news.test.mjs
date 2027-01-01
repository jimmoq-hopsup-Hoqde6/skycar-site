import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPost, isNew, newsFor, newsLink, readTechnicianNews, startingFilter } from '../../src/domain/news/technician-news.mjs';
import { createTechnicianNewsHandlers, newsFault } from '../../src/server/news/technician-news-http.mjs';

const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const input = { kind: 'discount', audience: 'repair', areas: ['SA', 'VIC'], title: ' Paint supplier ', body: '10% off', link: 'supplier.com.au', ends_on: '2027-01-31' };
const post = { id, kind: 'update', audience: 'all', areas: [], title: 'Hello', body: 'News', link: null, ends_on: null, published_at: '2026-12-31T00:00:00Z' };

test('a technician starts on their own trade, and news for everyone always shows', () => {
  assert.equal(startingFilter(['repair']), 'repair');
  assert.equal(startingFilter(['cleaning', 'repair']), 'all');
  const posts = ['all', 'repair', 'cleaning'].map(audience => ({ audience }));
  assert.deepEqual(newsFor(posts, 'cleaning').map(item => item.audience), ['all', 'cleaning']);
  assert.equal(newsFor(posts, 'all').length, 3);
});

test('news is new until this phone has shown it', () => {
  const now = Date.parse('2027-01-02T00:00:00Z');
  assert.equal(isNew(post, null, now), true);
  assert.equal(isNew(post, post.published_at, now), false);
  assert.equal(isNew(post, null, Date.parse('2027-03-01T00:00:00Z')), false, 'a first visit doesn’t mark old news');
});

test('only safe web addresses are kept', () => {
  assert.equal(newsLink('supplier.com.au/deal'), 'https://supplier.com.au/deal');
  for (const bad of ['http://supplier.com.au', 'javascript:alert(1)', 'supplier', 'https://a:b@supplier.com.au', '']) assert.equal(newsLink(bad), null, bad);
});

test('a post is tidied, and each mistake is named', () => {
  assert.deepEqual(checkPost(input).post, { ...input, title: 'Paint supplier', link: 'https://supplier.com.au/' });
  const wrong = checkPost({ kind: '', audience: '', areas: ['Adelaide'], title: '', body: '', link: 'x', ends_on: '2027-02-30' });
  assert.equal(wrong.post, null);
  assert.deepEqual(Object.keys(wrong.errors).sort(), ['areas', 'audience', 'body', 'ends_on', 'kind', 'link', 'title']);
  assert.throws(() => readTechnicianNews({ services: ['repair'], posts: [{ ...post, link: 'javascript:alert(1)' }] }));
});

test('technicians read, staff change, and only from Skycar', async () => {
  const calls = [];
  const handlers = createTechnicianNewsHandlers({
    read: async () => ({ account, data: { services: ['repair'], posts: [post] } }), list: async () => [post],
    save: async (...args) => { calls.push(args); }, remove: async value => { calls.push(value); throw newsFault('NOT_FOUND'); },
  }, { logger: { info() {}, error() {} } });
  const send = (body, origin = 'https://skycar.test') => handlers.change(new Request('https://skycar.test/api', { method: 'POST', body: JSON.stringify(body), headers: { origin, 'content-type': 'application/json' } }));
  const read = await handlers.read(new Request('https://skycar.test/api'));
  assert.equal(read.headers.get('x-skycar-account'), account);
  assert.equal((await read.json()).data.posts.length, 1);
  assert.equal((await send({ action: 'save', id, ...input })).status, 200);
  assert.equal((await send({ action: 'save', id, ...input }, 'https://elsewhere.test')).status, 403);
  const refused = await send({ action: 'save', id, ...input, title: '' });
  assert.equal(refused.status, 400); assert.ok((await refused.json()).error.fieldErrors.title);
  for (const bad of [null, { action: 'save' }, { action: 'publish', id, ...input }, { action: 'remove', id: 'x' }, { action: 'save', id, ...input, extra: 1 }]) assert.equal((await send(bad)).status, 400);
  assert.equal((await send({ action: 'remove', id })).status, 404);
  assert.deepEqual(calls, [[id, checkPost(input).post], id]);
});
