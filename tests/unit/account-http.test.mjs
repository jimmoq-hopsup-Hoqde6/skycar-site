import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountHandlers } from '../../src/server/auth/account-http.mjs';
import { safeReturnPath } from '../../src/server/auth/http.mjs';

const now = 1_800_000_000_000;
const token = 'pkce_0123456789abcdef0123456789abcdef';
const userId = '20000000-0000-4000-8000-000000000002';
const request = (body, headers = {}) => new Request('https://skycar.test/api/v1/auth/x', {
  method: 'POST', headers: { origin: 'https://skycar.test', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const claims = (method, age = 60) => ({ data: { claims: { sub: userId, amr: [{ method, timestamp: now / 1000 - age }] } }, error: null });

function setup(auth = {}, enabled = true) {
  const calls = [];
  const logs = [];
  const stub = (name, value) => async (...args) => { calls.push([name, ...args]); return typeof auth[name] === 'function' ? auth[name](...args) : auth[name] ?? value; };
  const session = { data: { user: { id: userId }, session: { user: { id: userId } } }, error: null };
  const client = {
    auth: {
      signUp: stub('signUp', { data: { user: { id: userId }, session: null }, error: null }),
      resetPasswordForEmail: stub('resetPasswordForEmail', { data: {}, error: null }),
      verifyOtp: stub('verifyOtp', session), exchangeCodeForSession: stub('exchangeCodeForSession', session),
      getClaims: stub('getClaims', claims('otp')), updateUser: stub('updateUser', { data: { user: { id: userId } }, error: null }),
      getUser: stub('getUser', { data: { user: { id: userId } }, error: null }), signOut: stub('signOut', { error: null }),
    },
    from: () => ({ select: () => ({ eq: async () => ({ data: [{ user_id: userId, role: 'technician' }], error: null }) }) }),
  };
  const handlers = createAccountHandlers({ connect: async () => client, enabled: () => enabled },
    { now: () => now, logger: { info: line => logs.push(line), error: line => logs.push(line) } });
  return { calls, logs, handlers };
}
const read = async response => ({ status: response.status, ...(await response.json()) });

test('sign-up emails a link on Skycar’s own address and never uses a password the visitor chose', async () => {
  const { calls, logs, handlers } = setup();
  const body = await read(await handlers.signUp(request({ email: ' New@Example.Test ', next: '/technician/apply' })));
  assert.deepEqual(body.data, { emailSent: true });
  const [, input] = calls[0];
  assert.equal(input.email, 'new@example.test');
  assert.ok(input.password.length >= 40);
  assert.equal(input.options.emailRedirectTo, 'https://skycar.test/auth/confirm?flow=signup&next=%2Ftechnician%2Fapply');
  assert.doesNotMatch(logs.join(), /example\.test/);
  await handlers.signUp(request({ email: 'new@example.test' }));
  assert.notEqual(calls[1][1].password, input.password);
  assert.equal((await handlers.signUp(request({ email: 'new@example.test', password: 'chosen-by-visitor' }))).status, 400);
});

test('sign-up and reset give the same reply whether or not the email has an account', async () => {
  const existing = setup({ signUp: { data: { user: null, session: null }, error: { code: 'user_already_exists', status: 422 } },
    resetPasswordForEmail: { error: { code: 'over_email_send_rate_limit', status: 429 } } });
  const fresh = setup();
  for (const action of ['signUp', 'requestReset']) {
    const [a, b] = await Promise.all([existing, fresh].map(async item => read(await item.handlers[action](request({ email: 'a@example.test' })))));
    assert.deepEqual([a.status, a.data], [b.status, b.data]);
  }
});

test('sign-up refuses and signs out when Supabase skips email confirmation', async () => {
  const { calls, handlers } = setup({ signUp: { data: { user: { id: userId }, session: { user: { id: userId } } }, error: null } });
  assert.equal((await read(await handlers.signUp(request({ email: 'a@example.test' })))).error.code, 'AUTH_UNAVAILABLE');
  assert.deepEqual(calls.at(-1), ['signOut', { scope: 'local' }]);
});

test('undeliverable email and rate limits are reported, never as success', async () => {
  for (const [error, status] of [[{ code: 'email_address_not_authorized', status: 400 }, 503], [{ code: 'over_request_rate_limit', status: 429 }, 429]]) {
    for (const action of ['signUp', 'requestReset']) {
      const { handlers } = setup({ signUp: { data: {}, error }, resetPasswordForEmail: { error } });
      assert.equal((await handlers[action](request({ email: 'a@example.test' }))).status, status);
    }
  }
});

test('closed accounts, other sites, bad emails and unsafe return pages never reach Supabase', async () => {
  for (const action of ['signUp', 'requestReset']) {
    for (const [body, headers, enabled, status] of [
      [{ email: 'a@example.test' }, {}, false, 403], [{ email: 'a@example.test' }, { origin: 'https://evil.test' }, true, 403],
      [{ email: 'nope' }, {}, true, 400], [{ email: 'a@example.test', next: 'https://evil.test/' }, {}, true, 400],
    ]) {
      const { calls, handlers } = setup({}, enabled);
      assert.equal((await handlers[action](request(body, headers))).status, status);
      assert.deepEqual(calls, []);
    }
  }
});

test('emailed links are exchanged once and lead to choosing a password', async () => {
  const { calls, handlers } = setup();
  const signup = await read(await handlers.confirm(request({ flow: 'signup', token_hash: token, next: '/technician/apply' })));
  assert.equal(signup.data.redirectTo, '/auth/update-password?flow=signup&next=%2Ftechnician%2Fapply');
  const reset = await read(await handlers.confirm(request({ flow: 'recovery', token_hash: token })));
  assert.equal(reset.data.redirectTo, '/auth/update-password?flow=recovery');
  await handlers.confirm(request({ flow: 'recovery', code: '11111111-1111-4111-8111-111111111111' }));
  assert.deepEqual(calls, [['verifyOtp', { token_hash: token, type: 'email' }], ['verifyOtp', { token_hash: token, type: 'recovery' }],
    ['exchangeCodeForSession', '11111111-1111-4111-8111-111111111111']]);
});

test('incomplete, expired and unavailable links are told apart', async () => {
  for (const body of [{ flow: 'signup' }, { flow: 'invite', token_hash: token }, { flow: 'signup', token_hash: token, code: token }, { flow: 'signup', token_hash: '<script>' }]) {
    const { calls, handlers } = setup();
    assert.equal((await handlers.confirm(request(body))).status, 400);
    assert.deepEqual(calls, []);
  }
  for (const [error, code] of [[{ code: 'otp_expired', status: 403 }, 'LINK_INVALID'], [{ status: 0 }, 'AUTH_UNAVAILABLE'], [{ status: 502 }, 'AUTH_UNAVAILABLE']]) {
    const { handlers } = setup({ verifyOtp: { data: {}, error } });
    assert.equal((await read(await handlers.confirm(request({ flow: 'signup', token_hash: token })))).error.code, code);
  }
});

test('a password is saved only soon after an emailed link', async () => {
  for (const [value, allowed] of [[claims('otp'), true], [claims('recovery'), true], [claims('email/signup'), true], [claims('otp', 3601), false],
    [claims('password'), false], [{ data: { claims: { sub: userId } }, error: null }, false], [{ data: null, error: null }, false]]) {
    const { calls, handlers } = setup({ getClaims: value });
    const body = await read(await handlers.updatePassword(request({ password: 'correct horse battery' })));
    assert.equal(body.status, allowed ? 200 : 403);
    assert.equal(calls.some(([name]) => name === 'updateUser'), allowed);
    if (allowed) {
      assert.equal(body.data.redirectTo, '/technician/jobs');
      assert.deepEqual(calls.find(([name]) => name === 'signOut'), ['signOut', { scope: 'others' }]);
    }
  }
});

test('password rules are explained and a saved password is never reported as failed', async () => {
  for (const password of ['short', 'é'.repeat(40), 1234567890]) {
    const { calls, handlers } = setup();
    assert.equal((await handlers.updatePassword(request({ password }))).status, 400);
    assert.deepEqual(calls, []);
  }
  for (const [code, expected] of [['weak_password', 'WEAK_PASSWORD'], ['same_password', 'SAME_PASSWORD'], ['other', 'AUTH_UNAVAILABLE']]) {
    const { handlers } = setup({ updateUser: { data: {}, error: { code } } });
    assert.equal((await read(await handlers.updatePassword(request({ password: 'long enough here' })))).error.code, expected);
  }
  const { handlers } = setup({ signOut: () => { throw new Error('offline'); }, getUser: () => { throw new Error('offline'); } });
  assert.equal((await read(await handlers.updatePassword(request({ password: 'long enough here' })))).data.redirectTo, '/garage');
});

test('the technician review page is an exact return path', () => {
  assert.equal(safeReturnPath('/operations/technicians'), '/operations/technicians');
  assert.equal(safeReturnPath('/operations/dashboard'), '/operations/dashboard');
  assert.throws(() => safeReturnPath('/operations/technicians/x'));
});
