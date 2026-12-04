import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiFault } from '../../src/server/http/api-boundary.mjs';
import { createAuthHandlers, safeReturnPath } from '../../src/server/auth/http.mjs';

const requestId = '10000000-0000-4000-8000-000000000001';

function request(path, body, headers = {}) {
  return new Request(`https://skycar.test${path}`, {
    method: 'POST',
    headers: { origin: 'https://skycar.test', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function setup(overrides = {}) {
  const calls = [];
  const auth = {
    signInWithPassword: async value => { calls.push(['signIn', value]); return { error: null }; },
    signOut: async value => { calls.push(['signOut', value]); return { error: null }; },
    ...overrides,
  };
  const logs = [];
  const handlers = createAuthHandlers({ connect: async () => ({ auth }) }, {
    makeRequestId: () => requestId,
    now: () => 10,
    logger: { info: value => logs.push(value), error: value => logs.push(value) },
  });
  return { calls, handlers, logs };
}

test('sign in normalizes only the email and returns an allow-listed local path', async () => {
  const { calls, handlers } = setup();
  const response = await handlers.signIn(request('/api/v1/auth/sign-in', {
    email: '  PERSON@Example.Test ', password: '  exact password  ', next: '/care/request?from=garage#form',
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('vary'), 'Cookie');
  assert.deepEqual(calls, [['signIn', { email: 'person@example.test', password: '  exact password  ' }]]);
  assert.equal((await response.json()).data.redirectTo, '/care/request?from=garage#form');
});

test('same-origin accepts a validated public host when a proxy rewrites the request URL', async () => {
  const { calls, handlers } = setup();
  const proxied = new Request('http://localhost:3100/api/v1/auth/sign-in', {
    method: 'POST',
    headers: {
      origin: 'https://staging.skycar.test',
      host: '127.0.0.1:3100',
      'x-forwarded-host': 'staging.skycar.test',
      'x-forwarded-proto': 'https',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ email: 'person@example.test', password: 'secret', next: '/garage' }),
  });
  const previous = process.env.SKYCAR_APP_ORIGIN;
  try {
    process.env.SKYCAR_APP_ORIGIN = 'https://staging.skycar.test';
    assert.equal((await handlers.signIn(proxied)).status, 200);
    assert.equal(calls.length, 1);
    const forged = request('/api/v1/auth/sign-in', { email: 'person@example.test', password: 'secret' }, {
      origin: 'https://attacker.test', 'x-forwarded-host': 'attacker.test', 'x-forwarded-proto': 'https',
    });
    assert.equal((await handlers.signIn(forged)).status, 403);
    assert.equal(calls.length, 1, 'Forwarded headers do not authorize another sign-in');
  } finally {
    if (previous === undefined) delete process.env.SKYCAR_APP_ORIGIN;
    else process.env.SKYCAR_APP_ORIGIN = previous;
  }
});

test('request-status and My Jobs return paths survive sign-in', () => {
  assert.equal(safeReturnPath('/care/requests/11111111-1111-4111-8111-111111111111'), '/care/requests/11111111-1111-4111-8111-111111111111');
  assert.equal(safeReturnPath('/garage/jobs'), '/garage/jobs');
});

test('the operations sign-in link returns to the exact operations page', async () => {
  const path = '/operations/care';
  assert.equal(safeReturnPath(path), path);
  assert.equal(safeReturnPath(path + '?from=sign-in#queue'), path + '?from=sign-in#queue');
  const { calls, handlers } = setup();
  const response = await handlers.signIn(request('/api/v1/auth/sign-in', {
    email: 'operator@example.test', password: 'test-only', next: path,
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.redirectTo, path);
  assert.equal(calls.length, 1);
});

for (const next of ['/operations', '/operations/care-other', '/operations/care/child', '/operations/care/../secrets']) {
  test(`reject unapproved operations return path ${JSON.stringify(next)}`, async () => {
    const { calls, handlers } = setup();
    assert.throws(() => safeReturnPath(next), error => error instanceof ApiFault && error.code === 'VALIDATION_FAILED');
    const response = await handlers.signIn(request('/api/v1/auth/sign-in', {
      email: 'operator@example.test', password: 'test-only', next,
    }));
    assert.equal(response.status, 400);
    assert.equal(calls.length, 0);
  });
}

for (const next of ['https://evil.test/', '//evil.test/', '/\\evil.test/', '/api/v1/garage/vehicles', '/auth/sign-out', '/', 'javascript:alert(1)']) {
  test(`reject unsafe return path ${JSON.stringify(next)}`, () => {
    assert.throws(() => safeReturnPath(next), error => error instanceof ApiFault && error.code === 'VALIDATION_FAILED');
  });
}

for (const [label, body, headers, status] of [
  ['cross origin', { email: 'a@example.test', password: 'secret' }, { origin: 'https://evil.test' }, 403],
  ['missing origin', { email: 'a@example.test', password: 'secret' }, { origin: '' }, 403],
  ['non-json', { email: 'a@example.test', password: 'secret' }, { 'content-type': 'text/plain' }, 415],
  ['bad JSON', '{', {}, 400],
  ['unknown field', { email: 'a@example.test', password: 'secret', role: 'admin' }, {}, 400],
  ['invalid email', { email: 'not-an-email', password: 'secret' }, {}, 400],
  ['empty password', { email: 'a@example.test', password: '' }, {}, 400],
  ['oversized body', ' '.repeat(8193), { 'content-length': '1' }, 413],
]) {
  test(`reject ${label} before contacting Supabase`, async () => {
    const { calls, handlers } = setup();
    const response = await handlers.signIn(request('/api/v1/auth/sign-in', body, headers));
    assert.equal(response.status, status);
    assert.equal(calls.length, 0);
  });
}

test('provider sign-in rejection stays generic in the response and log', async () => {
  const { handlers, logs } = setup({
    signInWithPassword: async () => ({ error: new Error('provider detail for person@example.test password=secret') }),
  });
  const response = await handlers.signIn(request('/api/v1/auth/sign-in', {
    email: 'person@example.test', password: 'secret', next: '/garage',
  }));
  const serialized = JSON.stringify(await response.json());
  assert.equal(response.status, 401);
  assert.match(serialized, /INVALID_CREDENTIALS/);
  assert.doesNotMatch(serialized, /person@|password=|provider detail/);
  assert.doesNotMatch(logs[0], /person@|password=|provider detail/);
  assert.match(logs[0], /\/api\/v1\/auth\/sign-in/);
});

test('unexpected sign-in failure is redacted and never reports success', async () => {
  const { handlers, logs } = setup({ signInWithPassword: async () => { throw new Error('secret transport failure'); } });
  const response = await handlers.signIn(request('/api/v1/auth/sign-in', {
    email: 'person@example.test', password: 'secret', next: '/garage',
  }));
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /secret transport/);
  assert.doesNotMatch(logs[0], /secret transport/);
});

test('sign out is same-origin, local-scope and returns the sign-in page', async () => {
  const { calls, handlers } = setup();
  const response = await handlers.signOut(request('/api/v1/auth/sign-out', {}));
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [['signOut', { scope: 'local' }]]);
  assert.equal((await response.json()).data.redirectTo, '/auth/sign-in');
});

test('sign out rejects cross-origin and non-empty requests before contacting Supabase', async () => {
  for (const candidate of [
    request('/api/v1/auth/sign-out', {}, { origin: 'https://evil.test' }),
    request('/api/v1/auth/sign-out', { scope: 'global' }),
  ]) {
    const { calls, handlers } = setup();
    assert.ok([400, 403].includes((await handlers.signOut(candidate)).status));
    assert.equal(calls.length, 0);
  }
});

test('sign-out provider failure is retryable and redacted', async () => {
  const { handlers } = setup({ signOut: async () => ({ error: new Error('private token') }) });
  const response = await handlers.signOut(request('/api/v1/auth/sign-out', {}));
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.error.code, 'SIGN_OUT_FAILED');
  assert.equal(body.error.retryable, true);
  assert.doesNotMatch(JSON.stringify(body), /private token/);
});

test('customer journey recovery link survives sign-in with its exact request path', async () => {
  const path = '/care/journey/11111111-1111-4111-8111-111111111111';
  const recoveryLink = new URL('/auth/sign-in?next=' + encodeURIComponent(path), 'https://skycar.test');
  const { calls, handlers } = setup();
  const response = await handlers.signIn(request('/api/v1/auth/sign-in', {
    email: 'person@example.test', password: 'secret', next: recoveryLink.searchParams.get('next'),
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.redirectTo, path);
  assert.equal(calls.length, 1);
  assert.equal(safeReturnPath(path + '?from=receipt#photos'), path + '?from=receipt#photos');
});

test('journey lookalikes and traversal cannot authorize a sign-in return', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  for (const next of [
    '/care/journey', '/care/journey/not-a-uuid', '/care/journey-other/' + id,
    '/care/journey/' + id + '/extra', '/care/journey/' + id + '/../../operations',
    '/care/journey/%2e%2e/operations', '//evil.test/care/journey/' + id,
    'https://evil.test/care/journey/' + id,
  ]) {
    const { calls, handlers } = setup();
    const response = await handlers.signIn(request('/api/v1/auth/sign-in', {
      email: 'person@example.test', password: 'secret', next,
    }));
    assert.equal(response.status, 400, next);
    assert.equal((await response.json()).error.code, 'VALIDATION_FAILED', next);
    assert.equal(calls.length, 0, next);
  }
});

const workspaceUserId = '20000000-0000-4000-8000-000000000002';
const otherWorkspaceUserId = '30000000-0000-4000-8000-000000000003';
const workspaceCredentials = { email: 'workspace@example.test', password: 'workspace-password' };
const privateProviderDetail = 'private-provider-detail workspace@example.test token=private-token';

function workspaceSetup(options = {}) {
  const userId = options.userId ?? workspaceUserId;
  const calls = [];
  const logs = [];
  const query = {
    select(columns) {
      calls.push(['select', columns]);
      if (options.throwAt === 'select') throw new Error(privateProviderDetail);
      return this;
    },
    async eq(column, value) {
      calls.push(['eq', column, value]);
      if (options.throwAt === 'eq') throw new Error(privateProviderDetail);
      return Object.hasOwn(options, 'roleResult') ? options.roleResult : {
        data: (options.roles ?? ['customer']).map(role => ({ user_id: userId, role })), error: null,
      };
    },
  };
  const client = {
    auth: {
      async signInWithPassword(credentials) {
        calls.push(['signIn', credentials]);
        return Object.hasOwn(options, 'signInResult') ? options.signInResult : {
          data: { user: { id: userId } }, error: null,
        };
      },
      async getUser() {
        calls.push(['getUser']);
        if (options.throwAt === 'getUser') throw new Error(privateProviderDetail);
        return Object.hasOwn(options, 'verifiedResult') ? options.verifiedResult : {
          data: { user: { id: userId } }, error: null,
        };
      },
    },
    from(table) {
      calls.push(['from', table]);
      if (options.throwAt === 'from') throw new Error(privateProviderDetail);
      return query;
    },
  };
  const handlers = createAuthHandlers({ connect: async () => { calls.push(['connect']); return client; } }, {
    makeRequestId: () => requestId,
    now: () => 10,
    logger: { info: value => logs.push(value), error: value => logs.push(value) },
  });
  return { calls, handlers, logs };
}

function workspaceSignIn(handlers, input = {}) {
  return handlers.signIn(request('/api/v1/auth/sign-in', { ...workspaceCredentials, ...input }));
}

async function assertWorkspaceUnavailable(response, logs) {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await response.json();
  assert.deepEqual(body, {
    error: {
      code: 'AUTH_UNAVAILABLE',
      message: 'Unable to open your workspace. Please try again.',
      fieldErrors: {},
      retryable: true,
    },
    meta: { requestId },
  });
  assert.equal(logs.length, 1);
  const log = JSON.parse(logs[0]);
  assert.equal(log.status, 503);
  assert.equal(log.code, 'AUTH_UNAVAILABLE');
  assert.equal(log.retryable, true);
  assert.equal(log.route, '/api/v1/auth/sign-in');
  for (const secret of [privateProviderDetail, workspaceCredentials.email, workspaceCredentials.password,
    'private-token', workspaceUserId, otherWorkspaceUserId]) {
    assert.ok(!JSON.stringify(body).includes(secret), 'response must redact provider and account details');
    assert.ok(!JSON.stringify(logs).includes(secret), 'logs must redact provider and account details');
  }
}

for (const [label, roles, destination] of [
  ['customer', ['customer'], '/garage'],
  ['technician', ['technician'], '/technician/jobs'],
  ['admin', ['admin'], '/operations/care'],
  ['fleet member', ['fleet_member'], '/garage'],
  ['fleet admin', ['fleet_admin'], '/garage'],
  ['no roles', [], '/garage'],
]) {
  test(`default ${label} workspace uses the verified session and scoped role query`, async () => {
    const { handlers, calls } = workspaceSetup({ roles });
    const response = await workspaceSignIn(handlers);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('vary'), 'Cookie');
    assert.equal((await response.json()).data.redirectTo, destination);
    assert.deepEqual(calls, [
      ['connect'], ['signIn', workspaceCredentials], ['getUser'],
      ['from', 'user_roles'], ['select', 'user_id,role'], ['eq', 'user_id', workspaceUserId],
    ]);
  });
}

test('absent, null and empty next values select the authenticated workspace', async () => {
  for (const next of [undefined, null, '']) {
    const { handlers } = workspaceSetup({ roles: ['technician'] });
    const response = await workspaceSignIn(handlers, { next });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.redirectTo, '/technician/jobs');
    assert.equal(safeReturnPath(next), '/garage');
    assert.equal(safeReturnPath(next, null), null);
  }
});

test('all known role combinations honor admin then technician precedence regardless of order or duplicates', async () => {
  const knownRoles = ['customer', 'technician', 'fleet_member', 'fleet_admin', 'admin'];
  for (let mask = 0; mask < 2 ** knownRoles.length; mask++) {
    const roles = knownRoles.filter((_, index) => mask & (1 << index));
    const expected = roles.includes('admin') ? '/operations/care'
      : roles.includes('technician') ? '/technician/jobs' : '/garage';
    for (const ordered of [roles, [...roles].reverse(), [...roles, ...roles]]) {
      const { handlers } = workspaceSetup({ roles: ordered });
      const response = await workspaceSignIn(handlers);
      assert.equal(response.status, 200, JSON.stringify(ordered));
      assert.equal((await response.json()).data.redirectTo, expected, JSON.stringify(ordered));
    }
  }
});

test('separate signed-in accounts query their own session client without reusing roles', async () => {
  for (const [userId, roles, expected] of [
    [workspaceUserId, ['admin'], '/operations/care'],
    [otherWorkspaceUserId, ['customer'], '/garage'],
  ]) {
    const { handlers, calls } = workspaceSetup({ userId, roles });
    const response = await workspaceSignIn(handlers);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.redirectTo, expected);
    assert.deepEqual(calls.at(-1), ['eq', 'user_id', userId]);
    assert.equal(calls.filter(([name]) => name === 'connect').length, 1);
  }
});

for (const [label, verifiedResult] of [
  ['missing verification envelope', undefined],
  ['null verification envelope', null],
  ['missing verified user', { data: {} }],
  ['null verified user', { data: { user: null } }],
  ['missing verified ID', { data: { user: {} } }],
  ['non-string verified ID', { data: { user: { id: 123 } } }],
  ['malformed verified ID', { data: { user: { id: 'not-a-uuid' } } }],
  ['invalid UUID version', { data: { user: { id: '20000000-0000-0000-8000-000000000002' } } }],
  ['invalid UUID variant', { data: { user: { id: '20000000-0000-4000-0000-000000000002' } } }],
  ['different verified account', { data: { user: { id: otherWorkspaceUserId } } }],
  ['verification error with a user', { data: { user: { id: workspaceUserId } }, error: new Error(privateProviderDetail) }],
]) {
  test(`${label} fails closed before querying roles`, async () => {
    const { handlers, calls, logs } = workspaceSetup({ verifiedResult });
    await assertWorkspaceUnavailable(await workspaceSignIn(handlers), logs);
    assert.deepEqual(calls, [['connect'], ['signIn', workspaceCredentials], ['getUser']]);
  });
}

for (const [label, signInResult] of [
  ['missing sign-in data', { error: null }],
  ['missing sign-in user', { data: {}, error: null }],
  ['null sign-in user', { data: { user: null }, error: null }],
  ['missing sign-in ID', { data: { user: {} }, error: null }],
  ['different sign-in account', { data: { user: { id: otherWorkspaceUserId } }, error: null }],
]) {
  test(`${label} cannot bind the verified session to this sign-in`, async () => {
    const { handlers, calls, logs } = workspaceSetup({ signInResult });
    await assertWorkspaceUnavailable(await workspaceSignIn(handlers), logs);
    assert.deepEqual(calls, [['connect'], ['signIn', workspaceCredentials], ['getUser']]);
  });
}

for (const [label, roleResult] of [
  ['missing role result', undefined],
  ['null role result', null],
  ['missing role data', {}],
  ['null role data', { data: null }],
  ['object role data', { data: { role: 'admin' } }],
  ['string role data', { data: 'admin' }],
  ['too many roles', { data: Array.from({ length: 101 }, () => ({ user_id: workspaceUserId, role: 'admin' })) }],
  ['null row', { data: [null] }],
  ['array row', { data: [[]] }],
  ['string row', { data: ['admin'] }],
  ['numeric row', { data: [1] }],
  ['missing row account', { data: [{ role: 'admin' }] }],
  ['foreign row account', { data: [{ user_id: otherWorkspaceUserId, role: 'admin' }] }],
  ['non-string row account', { data: [{ user_id: 123, role: 'admin' }] }],
  ['missing role', { data: [{ user_id: workspaceUserId }] }],
  ['non-string role', { data: [{ user_id: workspaceUserId, role: ['admin'] }] }],
  ['unknown role', { data: [{ user_id: workspaceUserId, role: 'owner' }] }],
  ['case-changed role', { data: [{ user_id: workspaceUserId, role: 'Admin' }] }],
  ['padded role', { data: [{ user_id: workspaceUserId, role: 'admin ' }] }],
  ['unknown role after admin', { data: [
    { user_id: workspaceUserId, role: 'admin' }, { user_id: workspaceUserId, role: 'owner' },
  ] }],
  ['foreign account after admin', { data: [
    { user_id: workspaceUserId, role: 'admin' }, { user_id: otherWorkspaceUserId, role: 'customer' },
  ] }],
  ['provider error with valid roles', { data: [{ user_id: workspaceUserId, role: 'admin' }], error: new Error(privateProviderDetail) }],
]) {
  test(`${label} produces a retryable redacted workspace failure`, async () => {
    const { handlers, calls, logs } = workspaceSetup({ roleResult });
    await assertWorkspaceUnavailable(await workspaceSignIn(handlers), logs);
    assert.deepEqual(calls.at(-1), ['eq', 'user_id', workspaceUserId]);
  });
}

test('the maximum supported role result remains valid', async () => {
  const { handlers } = workspaceSetup({ roles: Array(100).fill('technician') });
  const response = await workspaceSignIn(handlers);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.redirectTo, '/technician/jobs');
});

for (const throwAt of ['getUser', 'from', 'select', 'eq']) {
  test(`provider exception at ${throwAt} is retryable and redacted`, async () => {
    const { handlers, calls, logs } = workspaceSetup({ throwAt });
    await assertWorkspaceUnavailable(await workspaceSignIn(handlers), logs);
    assert.equal(calls.at(-1)[0], throwAt);
  });
}

test('rejected credentials do not trigger session verification or role queries', async () => {
  const { handlers, calls, logs } = workspaceSetup({
    signInResult: { data: { user: { id: workspaceUserId } }, error: new Error(privateProviderDetail) },
  });
  const response = await workspaceSignIn(handlers);
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.error.code, 'INVALID_CREDENTIALS');
  assert.deepEqual(calls, [['connect'], ['signIn', workspaceCredentials]]);
  assert.ok(!JSON.stringify([body, logs]).includes(privateProviderDetail));
});

for (const next of [
  '/garage', '/garage/jobs?from=sign-in#jobs', '/care/request',
  '/care/requests/11111111-1111-4111-8111-111111111111',
  '/care/journey/11111111-1111-4111-8111-111111111111?from=receipt#photos',
  '/technician/jobs?from=sign-in#queue', '/operations/care?from=sign-in#queue',
]) {
  test(`explicit safe return ${next} bypasses default workspace lookup`, async () => {
    const { handlers, calls } = workspaceSetup({ roles: ['admin'], throwAt: 'getUser' });
    const response = await workspaceSignIn(handlers, { next });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.redirectTo, next);
    assert.deepEqual(calls, [['connect'], ['signIn', workspaceCredentials]]);
  });
}

for (const next of [
  'https://evil.test/', '//evil.test/', '/\\evil.test/', '/api/v1/garage/vehicles',
  '/auth/sign-out', '/', 'javascript:alert(1)', '/operations', '/operations/care/child',
  '/operations/care/../secrets', '/garage/../../secrets', '/technician-other',
  '/care/journey/not-a-uuid', '/garage\n', '/garage\u0000', '/garage\u007f',
  '/garage/' + 'a'.repeat(505), [' /garage'], ['/garage', '/technician/jobs'], 123, {},
]) {
  test(`unsafe next ${JSON.stringify(next)} fails before connecting to the provider`, async () => {
    const { handlers, calls } = workspaceSetup();
    const response = await workspaceSignIn(handlers, { next });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'VALIDATION_FAILED');
    assert.deepEqual(calls, []);
  });
}
