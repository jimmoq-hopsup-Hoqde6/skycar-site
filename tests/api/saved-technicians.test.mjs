// The built customer boundary for saved technicians, against a local Supabase stub. PostgreSQL acceptance checks the functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { guestCookie } from '../../src/server/care/journey/access.mjs';
import { readDevice } from '../../src/server/care/saved-technicians.mjs';

test('a guest keeps a technician in a private browser cookie, and only that cookie opens or uses the list', { timeout: 30000 }, async () => {
  const id = randomUUID(), key = randomUUID(), expert = randomUUID(), secret = 'sb_secret_' + 'synthetic'.repeat(4);
  const calls = [];
  const stub = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const path = req.url.split('?')[0].replace('/rest/v1/', '');
    res.setHeader('content-type', 'application/json');
    if (path === 'care_requests') return res.end('[]');
    if (path === 'care_guest_requests') return res.end(JSON.stringify([{ id, idempotency_key: key, payload: { name: 'Private Guest' } }]));
    if (path.startsWith('rpc/')) calls.push([path.slice(4), JSON.parse(raw || '{}')]);
    if (path === 'rpc/care_saved_technician_list') return res.end(JSON.stringify([{ expert_id: expert, name: 'Paint Studio', services: ['repair'], profile: null, can_take: true }]));
    if (path === 'rpc/care_submit_guest_request') return res.end(JSON.stringify({ id, stage: 'request_received', created_at: new Date().toISOString() }));
    if (path === 'rpc/care_dispatch_job') return res.end(JSON.stringify({ status: 'first', asked: 1, added: 1 }));
    if (path === 'rpc/care_due_job_dispatches') return res.end('[]');
    if (path === 'rpc/care_ask_first') return res.end('true');
    if (path.startsWith('rpc/')) { res.statusCode = 204; return res.end(); }
    res.statusCode = 404;
    res.end('{}');
  });
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const base = 'http://127.0.0.1:3451';
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '3451'], {
    env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_CARE: 'true', SKYCAR_APP_ORIGIN: base, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:' + stub.address().port,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: secret }, stdio: 'ignore',
  });
  const exited = once(server, 'exit');
  const named = name => calls.filter(call => call[0] === name).map(call => call[1]);
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/v1/health'); break; } catch { await delay(100); } }
    const booking = guestCookie(secret, id, key, false).split(';')[0];
    const send = (path, body, headers = {}, method = 'POST') => fetch(base + path, { method, headers: { origin: base, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const keep = `/api/v1/care/journey/${id}/saved-technician`, valid = { account: 'guest:' + id, keep: true };

    assert.equal((await send(keep, valid)).status, 404, 'not without the booking cookie');
    assert.equal((await send(keep, valid, { cookie: booking, origin: 'https://unrelated.example' })).status, 403);
    assert.equal((await send(keep, { ...valid, account: 'guest:' + randomUUID() }, { cookie: booking })).status, 404);
    assert.equal((await send(keep, { ...valid, expert_id: expert }, { cookie: booking })).status, 400, 'the browser never names the technician');
    assert.deepEqual(named('care_save_technician'), []);

    const saved = await send(keep, valid, { cookie: booking });
    assert.equal(saved.status, 200);
    const setCookie = saved.headers.get('set-cookie'), device = setCookie.split(';')[0];
    assert.match(setCookie, /Path=\/api\/v1\/care; HttpOnly; SameSite=Lax/);
    assert.deepEqual(named('care_save_technician'), [{ p_journey: id, p_actor: null, p_guest_key: key, p_device: readDevice(device), p_keep: true }]);
    assert.ok(!device.includes(readDevice(device)), 'the database only sees a hash');
    assert.equal((await send(keep, valid, { cookie: `${booking}; ${device}` })).headers.get('set-cookie'), null, 'the same list next time');

    const list = '/api/v1/care/saved-technicians';
    assert.deepEqual((await (await fetch(base + list)).json()).data, { technicians: [] });
    assert.deepEqual(named('care_saved_technician_list'), []);
    const mine = await fetch(base + list + '?service=repair&postcode=5000', { headers: { cookie: device } });
    assert.equal(mine.headers.get('cache-control'), 'private, no-store');
    assert.equal((await mine.json()).data.technicians[0].name, 'Paint Studio');
    assert.deepEqual(named('care_saved_technician_list'), [{ p_actor: null, p_device: readDevice(device), p_service: 'repair', p_postcode: '5000' }]);
    assert.equal((await fetch(base + list + '?postcode=50', { headers: { cookie: device } })).status, 400);
    assert.equal((await send(list, { expert_id: expert }, { cookie: device }, 'DELETE')).status, 200);
    assert.deepEqual(named('care_forget_technician'), [{ p_actor: null, p_device: readDevice(device), p_expert: expert }]);

    // Booking again: the choice is saved before the job is sent out, and never reaches the request details.
    const request = { name: 'Private Guest', email: 'guest@example.com', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', vehicle: 'Mazda 3', service: 'repair', description: 'Scratch on the bumper', preferred_window: 'flexible', consent: true };
    const book = (body, cookie) => send('/api/v1/care/guest-requests', body, { cookie, 'idempotency-key': randomUUID(), 'x-vercel-forwarded-for': '192.0.2.1' });
    calls.length = 0;
    assert.equal((await book({ ...request, saved_technician: expert }, device)).status, 201);
    for (let i = 0; i < 50 && !named('care_dispatch_job').length; i++) await delay(50);
    const order = calls.map(call => call[0]);
    assert.ok(order.indexOf('care_ask_first') > order.indexOf('care_submit_guest_request') && order.indexOf('care_ask_first') < order.indexOf('care_dispatch_job'), order.join());
    assert.deepEqual(named('care_ask_first'), [{ p_request: id, p_actor: null, p_device: readDevice(device), p_expert: expert }]);
    assert.ok(!('saved_technician' in named('care_submit_guest_request')[0].p_payload));
    calls.length = 0;
    assert.equal((await book(request, device)).status, 201);
    assert.equal((await book({ ...request, saved_technician: expert }, '')).status, 201);
    assert.deepEqual(named('care_ask_first'), [], 'not chosen, or no list: the normal flow');

    const everyone = `/api/v1/care/journey/${id}/ask-everyone`;
    assert.equal((await send(everyone, { account: valid.account })).status, 404);
    assert.equal((await send(everyone, { account: valid.account }, { cookie: booking })).status, 200);
    assert.deepEqual(named('care_ask_everyone'), [{ p_journey: id, p_actor: null, p_guest_key: key }]);
  } finally { server.kill('SIGTERM'); await exited; stub.close(); }
});
