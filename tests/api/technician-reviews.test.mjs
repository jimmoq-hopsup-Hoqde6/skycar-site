// Exercise the built customer boundary using a local Supabase stub. PostgreSQL
// acceptance tests separately check the functions and their permissions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { guestCookie } from '../../src/server/care/journey/access.mjs';

test('verified reviews require the booking cookie, matching account and origin, and never invoke a payout', { timeout: 30000 }, async () => {
  const id = randomUUID(), key = randomUUID(), expert = randomUUID();
  const secret = 'sb_secret_' + 'synthetic'.repeat(4);
  const writes = [], unexpected = [];
  const guest = { id, idempotency_key: key, payload: { name: 'Private Guest', phone: '0400000000' } };
  const stub = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const path = req.url.split('?')[0];
    res.setHeader('content-type', 'application/json');
    if (path === '/rest/v1/care_requests') return res.end('[]');
    if (path === '/rest/v1/care_guest_requests') return res.end(JSON.stringify([guest]));
    if (path === '/rest/v1/rpc/care_rating_state') return res.end(JSON.stringify({
      expert: 'Paint Studio', expert_id: expert, eligible: true, submitted: writes.length > 0,
    }));
    if (path === '/rest/v1/rpc/care_write_technician_review') {
      writes.push(JSON.parse(raw));
      res.statusCode = 204;
      return res.end();
    }
    if (path === '/rest/v1/rpc/care_review_profile') return res.end(JSON.stringify({
      name: 'Paint Studio', count: 1, average: 4, reviews: [{ stars: 4, comment: 'Careful paint match.', date: '2026-12-12' }],
    }));
    unexpected.push(path);
    res.statusCode = 500;
    res.end('{}');
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const base = 'http://127.0.0.1:3446';
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3446'], {
    env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_CARE: 'true', SKYCAR_APP_ORIGIN: base,
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:' + stub.address().port,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: secret }, stdio: 'ignore',
  });
  const exited = once(server, 'exit');
  try {
    for (let i = 0; i < 80; i++) {
      try { await fetch(base + '/api/v1/health'); break; } catch { await delay(100); }
    }
    const path = base + '/api/v1/care/journey/' + id + '/review';
    const cookie = guestCookie(secret, id, key, false).split(';')[0];
    const headers = { origin: base, cookie, 'content-type': 'application/json' };
    const valid = { account: 'guest:' + id, stars: 4, comment: 'Careful paint match.' };
    const post = (body = {}, extra = {}) => fetch(path, {
      method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify({ ...valid, ...body }),
    });
    assert.equal((await fetch(path)).status, 404);
    const state = await fetch(path, { headers });
    assert.equal(state.status, 200);
    assert.equal(state.headers.get('cache-control'), 'private, no-store');
    assert.equal(state.headers.get('x-skycar-account'), valid.account);
    assert.equal((await state.json()).data.eligible, true);
    assert.equal((await post({}, { cookie: '' })).status, 404);
    assert.equal((await post({ account: 'guest:' + randomUUID() })).status, 404);
    assert.equal((await post({}, { origin: 'https://unrelated.example' })).status, 403);
    for (const bad of [{ stars: 0 }, { stars: 6 }, { stars: 1.5 }, { comment: 'x'.repeat(501) }, { expert_id: expert }]) {
      assert.equal((await post(bad)).status, 400);
    }
    assert.deepEqual(writes, []);
    const saved = await post();
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { data: { submitted: true } });
    assert.deepEqual(writes, [{ p_journey: id, p_actor: null, p_guest_key: key, p_stars: 4, p_comment: valid.comment }]);
    const profile = await fetch(base + '/care/technicians/' + expert + '/reviews');
    assert.equal(profile.status, 200);
    const html = await profile.text();
    assert.ok(html.includes('Paint Studio') && html.includes(valid.comment) && html.includes('Verified booking'));
    for (const privateValue of [key, id, guest.payload.name, guest.payload.phone, secret]) assert.ok(!html.includes(privateValue));
    assert.deepEqual(unexpected, []);
  } finally {
    server.kill('SIGTERM');
    await exited;
    stub.close();
  }
});
