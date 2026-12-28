import test from 'node:test';
import assert from 'node:assert/strict';
import { createTwoStepHandlers } from '../../src/server/auth/two-step-http.mjs';
import { createAuthHandlers, twoStepPath } from '../../src/server/auth/http.mjs';

const id = '11111111-1111-4111-8111-111111111111', phone = '22222222-2222-4222-8222-222222222222';
const verified = { id: phone, factor_type: 'totp', status: 'verified' };
const call = (method, body) => new Request('https://skycar.test/api/v1/auth/two-step', { method, headers: { origin: 'https://skycar.test', 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
const emailed = [{ method: 'otp', timestamp: 9_900 }];

function setup({ role = 'admin', factors = [], aal = 'aal1', amr = [{ method: 'password', timestamp: 9_990 }], error = null } = {}) {
  const calls = [];
  const rows = role ? [{ user_id: id, role }] : [];
  const query = { select: () => query, eq: () => query, then: resolve => resolve({ data: rows.filter(row => query.only === undefined || row.role === query.only), error: null }) };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id, factors } }, error: null }),
      getClaims: async () => ({ data: { claims: { sub: id, aal, amr } }, error: null }),
      signInWithPassword: async () => ({ data: { user: { id, factors } }, error: null }),
      mfa: {
        unenroll: async value => { calls.push(['unenroll', value.factorId]); return { error: null }; },
        enroll: async () => { calls.push(['enroll']); return { data: { id: phone, totp: { secret: 'SECRET', uri: 'otpauth://x', qr_code: 'data:x' } }, error: null }; },
        challengeAndVerify: async value => { calls.push(['check', value]); return { error }; },
      },
    },
    from: () => { query.eq = (column, value) => { if (column === 'role') query.only = value; return query; }; query.only = undefined; return query; },
  };
  const options = { makeRequestId: () => id, now: () => 10_000_000, logger: { info() {}, error() {} } };
  const on = { connect: async () => client };
  return { calls, two: createTwoStepHandlers(on, options), signIn: required => createAuthHandlers({ ...on, staffStepRequired: () => required }, options).signIn };
}
const read = async response => ({ status: response.status, ...(await response.json()) });

test('a password alone can’t connect a phone; the emailed link can', async () => {
  const password = setup();
  assert.equal((await read(await password.two.state(call('GET')))).data.step, 'email');
  assert.equal((await read(await password.two.start(call('POST', {})))).error.code, 'LINK_REQUIRED');
  assert.equal((await read(await password.two.check(call('PUT', { code: '123456', factor: phone })))).error.code, 'LINK_REQUIRED');
  assert.deepEqual(password.calls, []);
  const link = setup({ amr: emailed, factors: [{ id: phone, factor_type: 'totp', status: 'unverified' }] });
  assert.equal((await read(await link.two.state(call('GET')))).data.step, 'setup');
  assert.equal((await read(await link.two.start(call('POST', {})))).data.secret, 'SECRET');
  assert.deepEqual(link.calls, [['unenroll', phone], ['enroll']]);
});

test('customers and technicians can’t set one up, and a second phone needs the first', async () => {
  for (const role of ['customer', 'technician', null]) assert.equal((await read(await setup({ role, amr: emailed }).two.start(call('POST', {})))).status, 403);
  assert.equal((await read(await setup({ amr: emailed, factors: [verified] }).two.start(call('POST', {})))).error.code, 'ALREADY_SET_UP');
});

test('a code opens the page asked for, and a wrong one says so', async () => {
  const good = setup({ factors: [verified] });
  assert.equal((await read(await good.two.check(call('PUT', { code: '123 456', next: '/operations/dashboard' })))).data.redirectTo, '/operations/dashboard');
  assert.deepEqual(good.calls, [['check', { factorId: phone, code: '123456' }]]);
  assert.equal((await read(await good.two.check(call('PUT', { code: '123456', flow: 'recovery' })))).data.redirectTo, '/auth/update-password?flow=recovery');
  assert.equal((await read(await good.two.check(call('PUT', { code: '12345' })))).status, 400);
  assert.equal((await read(await good.two.check(call('PUT', { code: '123456', next: 'https://evil.test' })))).status, 400);
  assert.equal((await read(await setup({ factors: [verified], error: { code: 'mfa_verification_failed', status: 422 } }).two.check(call('PUT', { code: '123456' })))).error.code, 'CODE_WRONG');
  assert.equal((await read(await setup({ factors: [verified], error: { status: 429 } }).two.check(call('PUT', { code: '123456' })))).status, 429);
  assert.equal((await read(await setup().two.check(call('PUT', { code: '123456' })))).error.code, 'NOT_SET_UP');
  const crossSite = new Request('https://skycar.test/api/v1/auth/two-step', { method: 'PUT', headers: { origin: 'https://evil.test', 'content-type': 'application/json' }, body: '{"code":"123456"}' });
  assert.equal((await good.two.check(crossSite)).status, 403);
});

test('sign-in asks for the code when a phone is set up, or when staff must have one', async () => {
  const go = async (options, required) => (await read(await setup(options).signIn(required)(call('POST', { email: 'a@example.test', password: 'x' })))).data.redirectTo;
  assert.equal(await go({}, false), '/operations/care');
  assert.equal(await go({}, true), twoStepPath('/operations/care'));
  assert.equal(await go({ factors: [verified] }, false), twoStepPath('/operations/care'));
  assert.equal(await go({ role: 'customer' }, true), '/garage');
  assert.equal(await go({ role: 'technician' }, true), '/technician/jobs');
});
