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

const madeLink = (user = {}) => ({ data: { properties: { hashed_token: token }, user: { id: userId, ...user } }, error: null });
const confirmed = { email_confirmed_at: '2026-01-01T00:00:00Z' };

function setup(auth = {}, enabled = true) {
  const calls = [];
  const logs = [];
  const stub = (name, value) => async (...args) => { calls.push([name, ...args]); return typeof auth[name] === 'function' ? auth[name](...args) : auth[name] ?? value; };
  const session = { data: { user: { id: userId }, session: { user: { id: userId } } }, error: null };
  const client = {
    auth: {
      verifyOtp: stub('verifyOtp', session), exchangeCodeForSession: stub('exchangeCodeForSession', session),
      getClaims: stub('getClaims', claims('otp')), updateUser: stub('updateUser', { data: { user: { id: userId } }, error: null }),
      getUser: stub('getUser', { data: { user: { id: userId } }, error: null }), signOut: stub('signOut', { error: null }),
    },
    from: () => ({ select: () => ({ eq: async () => ({ data: [{ user_id: userId, role: 'technician' }], error: null }) }) }),
  };
  const background = [];
  const handlers = createAccountHandlers({
    connect: async () => client, enabled: () => enabled, take: stub('take', 'ok'),
    links: () => ({ generateLink: stub('generateLink', madeLink()) }),
    sendEmail: stub('sendEmail', true), later: task => { background.push(task); },
  }, { now: () => now, logger: { info: line => logs.push(line), error: line => logs.push(line) } });
  const settle = async () => { for (const task of background.splice(0)) await task(); };
  const emails = () => calls.filter(([name]) => name === 'sendEmail').map(([, message]) => message);
  return { calls, logs, handlers, settle, emails };
}
const read = async response => ({ status: response.status, ...(await response.json()) });

test('sign-up emails a link on Skycar’s own address and never takes a password from the visitor', async () => {
  const { calls, logs, handlers, emails } = setup();
  const body = await read(await handlers.signUp(request({ email: ' New@Example.Test ', next: '/technician/apply' }, { 'x-vercel-forwarded-for': '203.0.113.9, 10.0.0.1' })));
  assert.deepEqual(body.data, { emailSent: true });
  assert.deepEqual(calls.slice(0, 2), [['take', 'new@example.test', '203.0.113.9'], ['generateLink', { type: 'magiclink', email: 'new@example.test' }]]);
  assert.deepEqual(emails(), [{ kind: 'signup', to: 'new@example.test', link: `https://skycar.test/auth/confirm?flow=signup&next=%2Ftechnician%2Fapply&token_hash=${token}` }]);
  assert.doesNotMatch(logs.join(), /example\.test|pkce_/);
  assert.equal((await handlers.signUp(request({ email: 'new@example.test', password: 'chosen-by-visitor' }))).status, 400);
});

test('only the email says whether an address already has an account', async () => {
  const fresh = setup();
  const existing = setup({ generateLink: madeLink(confirmed) });
  const [a, b] = await Promise.all([existing, fresh].map(async item => read(await item.handlers.signUp(request({ email: 'a@example.test' })))));
  assert.deepEqual([a.status, a.data], [b.status, b.data]);
  assert.equal(existing.emails()[0].kind, 'existing');
  assert.match(existing.emails()[0].link, /flow=recovery/);

  const missing = setup({ generateLink: { data: {}, error: { code: 'user_not_found', status: 404 } } });
  const known = setup({ generateLink: madeLink(confirmed) });
  const [c, d] = await Promise.all([missing, known].map(async item => read(await item.handlers.requestReset(request({ email: 'a@example.test' })))));
  assert.deepEqual([c.status, c.data], [d.status, d.data]);
  // Nobody is looked up until the answer has gone, so its speed shows nothing either.
  assert.deepEqual([missing.calls.length, known.calls.length], [1, 1]);
  await missing.settle(); await known.settle();
  assert.deepEqual(missing.emails(), []); assert.deepEqual(missing.logs.filter(line => /not_sent/.test(line)), []);
  assert.deepEqual(known.emails(), [{ kind: 'recovery', to: 'a@example.test', link: `https://skycar.test/auth/confirm?flow=recovery&token_hash=${token}` }]);
});

test('an undelivered sign-up email is never reported as sent, and a lost reset email is logged', async () => {
  for (const auth of [{ sendEmail: false }, { sendEmail: () => { throw new Error('no key'); } }, { generateLink: { data: {}, error: { status: 500 } } }]) {
    const signup = setup(auth);
    assert.equal((await read(await signup.handlers.signUp(request({ email: 'a@example.test' })))).error.code, 'AUTH_UNAVAILABLE');
  }
  const reset = setup({ generateLink: { data: {}, error: { status: 500 } } });
  await reset.handlers.requestReset(request({ email: 'a@example.test' })); await reset.settle();
  assert.match(reset.logs.join(), /account_email_not_sent/);
  assert.doesNotMatch(reset.logs.join(), /example\.test/);
});

test('past a limit, or when the count fails, no account is made and no email is sent', async () => {
  for (const [take, status] of [['recipient_reached', 429], ['visitor_reached', 429], ['total_reached', 503], [() => { throw new Error('down'); }, 503]]) {
    for (const action of ['signUp', 'requestReset']) {
      const { calls, handlers, settle } = setup({ take });
      assert.equal((await handlers[action](request({ email: 'a@example.test' }))).status, status);
      await settle();
      assert.deepEqual(calls.map(([name]) => name), ['take']);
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
