import test from 'node:test';
import assert from 'node:assert/strict';
import { readPhoneState, showMobile } from '../../src/domain/technician/phone.mjs';
import { claimsOf, hashCode, hashDevice, LIMITS, requireSignInCode, sendCode, technicianPhoneMode } from '../../src/server/auth/sign-in-code.mjs';
import { createTextCodeHandlers, createTextCodeStep } from '../../src/server/auth/text-code-http.mjs';
import { createAuthHandlers } from '../../src/server/auth/http.mjs';
import { createAccountHandlers } from '../../src/server/auth/account-http.mjs';
import { createTextSender } from '../../src/server/notifications/text-sender.mjs';
import { createPhoneHandlers } from '../../src/server/technician/phone-http.mjs';

const ME = '11111111-1111-4111-8111-111111111111', SESSION = '22222222-2222-4222-8222-222222222222', SECRET = 'synthetic', NUMBER = '+61400000000', NEW = '+61411111111';
const quiet = { onEvent() {}, logger: { info() {}, error() {} } };
const token = claims => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;
const ask = (method, body) => new Request('https://skycar.example/api', { method, headers: { Origin: 'https://skycar.example', 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
const read = async response => ({ status: response.status, ...(await response.json()) });
/** A database whose answers are given by name; anything else fails. */
const database = answers => { const calls = []; return { calls, rpc: async (name, input) => { calls.push([name, input]); if (!Object.hasOwn(answers, name)) return { data: null, error: { message: 'down' } }; const answer = typeof answers[name] === 'function' ? answers[name](input) : answers[name]; return answer instanceof Error ? { data: null, error: { code: 'P0001', message: answer.message } } : { data: answer, error: null }; } }; };

test('practice never runs in production, and a missing key doesn’t switch codes off', () => {
  for (const [env, mode] of [[{}, 'off'], [{ TECHNICIAN_PHONE_CHECK: 'yes' }, 'off'], [{ TECHNICIAN_PHONE_CHECK: 'practice' }, 'practice'], [{ TECHNICIAN_PHONE_CHECK: 'practice', SKYCAR_ENV: 'production' }, 'off'], [{ TECHNICIAN_PHONE_CHECK: 'on' }, 'on']]) assert.equal(technicianPhoneMode(env), mode);
  assert.equal(showMobile(NUMBER), '0400 000 000'); assert.throws(() => readPhoneState({ mode: 'on' }));
});

test('a code is counted, texted and never shown, except in practice', async () => {
  const db = database({ care_phone_code_start: 'code-id' }), texts = [], send = async message => { texts.push(message); return 'sent'; };
  const input = { db, secret: SECRET, actor: ME, phone: '0400 000 000', send };
  assert.equal(await sendCode({ ...input, mode: 'on' }), null);
  const code = texts[0].text.match(/^\d{6}/)[0], [, counted] = db.calls[0];
  assert.deepEqual([texts[0].to, texts[0].key, counted.p_hash, counted.p_total], [NUMBER, 'code-id', hashCode(SECRET, ME, NUMBER, code), LIMITS.total]); assert.ok(!JSON.stringify(db.calls).includes(code));
  assert.notEqual(hashCode(SECRET, ME, NUMBER, code), hashCode(SECRET, ME, NEW, code));
  assert.match(await sendCode({ ...input, mode: 'practice' }), /^\d{6}$/); assert.equal(texts.length, 1);
  await assert.rejects(sendCode({ ...input, mode: 'on', send: async () => 'no_credit' }), { code: 'NOT_SENT' });
  await assert.rejects(sendCode({ ...input, mode: 'on', db: database({ care_phone_code_start: new Error('TOO_SOON') }) }), { code: 'TOO_SOON', status: 429 }); assert.equal(texts.length, 1, 'nothing is texted past a limit');
});

test('the text service gets one message, and its problems become one word', async () => {
  const requests = [], keys = { username: 'user', password: 'synthetic', sender: 'Skycar' }, message = { to: NUMBER, text: 'hi', key: 'k' };
  const sender = (status, body, changed) => createTextSender({ ...keys, ...changed, fetchImpl: async (url, init) => { requests.push([url, init]); if (!status) throw new Error('private'); return new Response(JSON.stringify(body ?? {}), { status }); } });
  assert.equal(await sender(200, { results: [{ status: 'success' }] })(message), 'sent');
  const [url, init] = requests[0]; assert.equal(new URL(url).host, 'api.mobilemessage.com.au'); assert.equal(init.headers['Idempotency-Key'], 'k');
  assert.deepEqual(JSON.parse(init.body), { messages: [{ to: NUMBER, message: 'hi', sender: 'Skycar', custom_ref: 'k' }] });
  for (const [status, body, word] of [[200, { results: [{ status: 'blocked' }] }, 'refused'], [200, null, 'refused'], [401, null, 'not_set_up'], [403, null, 'no_credit'], [429, null, 'unavailable'], [0, null, 'unavailable']]) assert.equal(await sender(status, body)(message), word);
  const before = requests.length; for (const wrong of [{ username: undefined }, { password: ' ' }, { sender: '' }]) assert.equal(await sender(200, {}, wrong)(message), 'not_set_up'); assert.equal(requests.length, before);
});

test('until the code is in, nobody is signed in, on every route', async () => {
  const client = () => ({ auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }), getSession: async () => ({ data: { session: { access_token: token({ session_id: SESSION }) } } }), getClaims: async () => ({ data: { claims: { sub: ME, session_id: SESSION } }, error: null }) } });
  const open = (answers, mode = 'on') => { const db = database(answers); return { db, client: requireSignInCode(client(), { mode: () => mode, db: () => db }) }; };
  const closed = open({ care_sign_in_needed: true });
  const user = await closed.client.auth.getUser(), claims = await closed.client.auth.getClaims();
  assert.equal(user.data.user, null); assert.equal(user.error.status, 401); assert.equal(claims.data, null); assert.ok(claims.error.__isAuthError);
  assert.deepEqual(closed.db.calls, [['care_sign_in_needed', { p_actor: ME, p_session: SESSION, p_practice: false }]], 'asked once');
  const passed = open({ care_sign_in_needed: false }); assert.equal((await passed.client.auth.getUser()).data.user.id, ME); assert.equal((await passed.client.auth.getClaims()).data.claims.sub, ME);
  await assert.rejects(open({}).client.auth.getUser(), { status: 503 }, 'a database problem never lets anyone in');
  const off = open({}, 'off'); assert.equal((await off.client.auth.getUser()).data.user.id, ME); assert.equal(off.db.calls.length, 0);
  assert.deepEqual(claimsOf('nonsense'), {});
});

const signIn = (answers, { mode = 'on', known = null, missing = true } = {}) => {
  const db = database({ care_sign_in_needed: missing, care_technician_phone_state: { technician: true, number: NUMBER, how: 'code', request: null }, ...answers }), kept = [], texts = [];
  const shared = { db: () => db, mode: () => mode, device: { read: async () => known, keep: async value => { kept.push(value); } } };
  const connect = async () => ({ auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }), getClaims: async () => ({ data: { claims: { sub: ME, session_id: SESSION, amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }] } }, error: null }),
    signInWithPassword: async () => ({ data: { user: { id: ME }, session: { access_token: token({ session_id: SESSION }) } }, error: null }), verifyOtp: async () => ({ data: { user: { id: ME }, session: { user: { id: ME }, access_token: token({ session_id: SESSION }) } }, error: null }), updateUser: async () => { throw new Error('the password must not change'); } } });
  const step = createTextCodeStep(shared);
  return { db, kept, texts, code: createTextCodeHandlers({ ...shared, connect, secret: () => SECRET, send: async message => { texts.push(message); return 'sent'; } }, quiet),
    auth: createAuthHandlers({ connect, textCodeNeeded: step.needed }, quiet), account: createAccountHandlers({ connect, enabled: () => true, textCodeNeeded: step.needed, textCodeMissing: step.missing }, quiet) };
};
const password = { email: 'sam@skycar.example', password: 'synthetic', next: '/technician/jobs' };

test('the right password leads to the code, except on a phone that was remembered', async () => {
  const to = async setup => (await read(await setup.auth.signIn(ask('POST', password)))).data.redirectTo;
  assert.equal(await to(signIn({})), '/auth/two-step?next=%2Ftechnician%2Fjobs');
  const remembered = signIn({ care_sign_in_remembered: true }, { known: 'device' }); assert.equal(await to(remembered), '/technician/jobs'); assert.equal(remembered.db.calls.at(-1)[1].p_device, hashDevice('device'));
  assert.match(await to(signIn({ care_sign_in_remembered: false }, { known: 'someone else' })), /two-step/);
  assert.equal(await to(signIn({}, { missing: false })), '/technician/jobs'); assert.equal(await to(signIn({}, { mode: 'off' })), '/technician/jobs');
  const link = await read(await signIn({}).account.confirm(ask('POST', { flow: 'recovery', token_hash: 'synthetic_token_value' }))); assert.equal(link.data.redirectTo, '/auth/two-step?flow=recovery');
  assert.equal((await read(await signIn({}).account.updatePassword(ask('POST', { password: 'a long enough password' })))).error.code, 'TWO_STEP_REQUIRED', 'an opened inbox isn’t enough');
});

test('the code goes to the number Skycar has, and the page never shows it in full', async () => {
  const setup = signIn({ care_phone_code_start: 'id', care_sign_in_confirm: 'checked', care_technician_phone_ask: null });
  const state = await read(await setup.code.state(ask('GET'))); assert.deepEqual(state.data, { step: 'code', phone: '04•• ••• 000', practice: false, request: null });
  assert.deepEqual((await read(await setup.code.start(ask('POST', { action: 'send' })))).data, { sent: true, practice_code: null }); assert.equal(setup.texts[0].to, NUMBER);
  for (const body of [{ action: 'send', phone: NEW }, { action: 'other' }, { action: 'new-number', phone: '123' }]) assert.equal((await setup.code.start(ask('POST', body))).status, 400); assert.equal(setup.texts.length, 1);
  assert.equal((await setup.code.check(ask('PUT', { code: '12', remember: true }))).status, 400);
  const good = await read(await setup.code.check(ask('PUT', { code: '123 456', remember: true }))), [, sent] = setup.db.calls.at(-1);
  assert.equal(good.data.redirectTo, '/technician/jobs'); assert.equal(sent.p_hash, hashCode(SECRET, ME, NUMBER, '123456')); assert.equal(sent.p_session, SESSION); assert.equal(sent.p_device, hashDevice(setup.kept[0]));
  await setup.code.check(ask('PUT', { code: '123456', remember: false })); assert.equal(setup.kept.length, 1); assert.equal(setup.db.calls.at(-1)[1].p_device, null);
  assert.equal((await setup.code.start(ask('POST', { action: 'new-number', phone: NEW }))).status, 200);
  for (const [answer, code] of [['wrong', 'CODE_WRONG'], ['expired', 'CODE_EXPIRED']]) { const failed = signIn({ care_sign_in_confirm: answer }); assert.equal((await read(await failed.code.check(ask('PUT', { code: '123456', remember: true })))).error.code, code); assert.equal(failed.kept.length, 0); }
});

test('a number is confirmed for the signed-in person, and staff sort out the rest', async () => {
  const setup = (answers, mode = 'on') => { const db = database({ care_technician_phone_state: { technician: true, number: NUMBER, how: 'practice', request: null }, ...answers }); return { db, api: createPhoneHandlers({ person: async () => ME, staff: async () => ME, db: () => db, secret: () => SECRET, mode: () => mode, send: async () => 'sent' }, quiet) }; };
  assert.equal((await read(await setup({}).api.read(ask('GET')))).data.checked, false, 'practice doesn’t count for real'); assert.equal((await read(await setup({}, 'practice').api.read(ask('GET')))).data.checked, true);
  const on = setup({ care_phone_code_start: 'id', care_phone_code_confirm: 'taken', care_phone_decide: new Error('PHONE_IN_USE') });
  assert.equal((await read(await on.api.write(ask('POST', { action: 'send', phone: '0411 111 111' })))).data.practice_code, null);
  assert.equal((await on.api.write(ask('POST', { action: 'confirm', phone: NEW, code: '123456' }))).status, 200);
  for (const body of [{ action: 'ask', phone: NEW }, { action: 'confirm', phone: NEW, code: '1' }, { action: 'send', phone: '08 8123 4567' }]) assert.equal((await on.api.write(ask('POST', body))).status, 400);
  const off = setup({ care_technician_phone_ask: null }, 'off'); assert.equal((await off.api.write(ask('POST', { action: 'ask', phone: NEW }))).status, 200); assert.equal((await off.api.write(ask('POST', { action: 'send', phone: NEW }))).status, 400);
  const choice = { user_id: ME, phone: NEW, decision: 'approved', checked: true };
  for (const body of [{ ...choice, checked: false }, { ...choice, note: 'a long enough note' }, { ...choice, decision: 'declined', checked: undefined, note: 'short' }, { ...choice, phone: '0411 111 111' }, { ...choice, move: 'yes' }]) assert.equal((await on.api.decide(ask('POST', body))).status, 400);
  assert.equal((await read(await on.api.decide(ask('POST', choice)))).error.code, 'PHONE_IN_USE'); assert.equal(on.db.calls.at(-1)[1].p_move, false);
});
