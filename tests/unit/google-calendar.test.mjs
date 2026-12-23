import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { SCOPES, consentUrl, createGoogleCalendar, createPracticeCalendar } from '../../src/server/google/calendar-client.mjs';
import { createGoogleCalendarHandlers } from '../../src/server/google/calendar-http.mjs';
import { syncCalendars } from '../../src/server/google/calendar-sync.mjs';
import { googleCalendarMode, openToken, sealToken } from '../../src/server/google/settings.mjs';

const env = { SKYCAR_ENV: 'staging', GOOGLE_CALENDAR: 'on', GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_TOKEN_KEY: randomBytes(32).toString('base64') };
const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', jobId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', origin = 'https://app.example';

// A small stand-in for Google that keeps calendars and events.
function fakeGoogle({ busy = [{ start: '2027-02-01T22:30:00Z', end: '2027-02-02T00:30:00Z' }], scope = SCOPES.join(' '), fail = {} } = {}) {
  const calendars = new Map(), calls = [];
  const answer = (status, body) => new Response(body === undefined || status === 204 ? null : JSON.stringify(body), { status });
  const fetch = async (url, options) => {
    const { pathname, host } = new URL(url), key = `${options.method} ${pathname}`;
    calls.push({ key, host, body: options.body instanceof URLSearchParams ? Object.fromEntries(options.body) : options.body ? JSON.parse(options.body) : null });
    for (const [part, status] of Object.entries(fail)) if (key.includes(part)) return answer(status, status === 400 ? { error: 'invalid_grant' } : { error: {} });
    if (pathname === '/token') return answer(200, { access_token: 'access', refresh_token: 'refresh', scope });
    if (pathname === '/revoke') return answer(200, {});
    if (pathname.endsWith('/freeBusy')) return answer(200, { calendars: { primary: { busy } } });
    if (key.endsWith('POST /calendar/v3/calendars')) { const id = `skycar-${calendars.size + 1}`; calendars.set(id, new Map()); return answer(200, { id }); }
    const [, calendarId, eventId] = pathname.match(/calendars\/([^/]+)\/events\/?(.*)$/), events = calendars.get(calendarId);
    if (!events) return answer(404, {});
    if (options.method === 'POST') { const event = JSON.parse(options.body); if (events.has(event.id)) return answer(409, {}); events.set(event.id, event); return answer(200, event); }
    if (!events.has(eventId)) return answer(404, {});
    if (options.method === 'DELETE') { events.delete(eventId); return answer(204); }
    events.set(eventId, JSON.parse(options.body)); return answer(200, {});
  };
  return { calendars, calls, client: createGoogleCalendar({ clientId: 'client', clientSecret: 'secret', fetch }) };
}
const job = (extra = {}) => ({ id: jobId, kind: 'booking', service: 'repair', postcode: '5000', starts_at: '2027-02-02T22:30:00+00:00', ends_at: '2027-02-03T01:30:00+00:00', action: 'put', known: false, ...extra });
function fakeDb(row) {
  const saved = [];
  return { saved, rpc: async (name, args) => {
    if (name === 'care_google_calendar_claim') return { data: [{ connection: 'c1', user_id: account, token: sealToken('refresh', account, env), practice: false, calendar_id: null, jobs: [], ...row }], error: null };
    saved.push(args); return { data: true, error: null };
  } };
}
const sync = (db, google) => syncCalendars({ db, google, appOrigin: origin, env, now: new Date('2027-02-01T00:00:00Z') });

test('off unless every setting is there, and practice never runs live', () => {
  assert.equal(googleCalendarMode(env), 'on');
  for (const name of ['GOOGLE_CALENDAR', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_TOKEN_KEY']) assert.equal(googleCalendarMode({ ...env, [name]: '' }), 'off', name);
  assert.equal(googleCalendarMode({ ...env, GOOGLE_TOKEN_KEY: 'short' }), 'off');
  assert.equal(googleCalendarMode({ GOOGLE_CALENDAR: 'practice', SKYCAR_ENV: 'staging' }), 'practice');
  assert.equal(googleCalendarMode({ GOOGLE_CALENDAR: 'practice', SKYCAR_ENV: 'production' }), 'off');
});

test('the saved key is unreadable without our secret, or on another account', () => {
  const sealed = sealToken('refresh', account, env);
  assert.ok(!sealed.includes('refresh')); assert.notEqual(sealed, sealToken('refresh', account, env));
  assert.equal(openToken(sealed, account, env), 'refresh');
  assert.throws(() => openToken(sealed, jobId, env));
  assert.throws(() => openToken(sealed, account, { ...env, GOOGLE_TOKEN_KEY: randomBytes(32).toString('base64') }));
  assert.throws(() => openToken('plain', account, env));
});

test('only the two small permissions are asked for, and both are needed', async () => {
  const url = new URL(consentUrl({ clientId: 'client', redirectUri: `${origin}/back`, state: 's' }));
  assert.equal(url.host, 'accounts.google.com');
  assert.deepEqual(url.searchParams.get('scope').split(' ').map(s => s.split('/').at(-1)), ['calendar.freebusy', 'calendar.app.created']);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(await fakeGoogle().client.exchange('code', 'x'), 'refresh');
  const partial = fakeGoogle({ scope: SCOPES[1] });
  assert.equal(await partial.client.exchange('code', 'x'), null);
  assert.ok(partial.calls.some(call => call.key === 'POST /revoke'), 'half a permission is handed back');
});

test('a check saves busy times and adds the job without customer details', async () => {
  const google = fakeGoogle(), db = fakeDb({ jobs: [job()] });
  assert.deepEqual(await sync(db, google.client), { checked: 1, failed: 0 });
  assert.deepEqual(db.saved[0].p_busy, [{ starts_at: '2027-02-01T22:30:00.000Z', ends_at: '2027-02-02T00:30:00.000Z' }]);
  assert.equal(db.saved[0].p_calendar_id, 'skycar-1'); assert.equal(db.saved[0].p_jobs.length, 1);
  const [event] = google.calendars.get('skycar-1').values();
  assert.deepEqual([event.summary, event.id, event.start.dateTime], ['Skycar repair (5000)', `b${jobId.replaceAll('-', '')}`, job().starts_at]);
  assert.match(event.id, /^[a-v0-9]{5,}$/);
  assert.ok(event.description.endsWith(`${origin}/technician/jobs/${jobId}`));
  assert.deepEqual(google.calls.find(call => call.key.endsWith('/freeBusy')).body.items, [{ id: 'primary' }]);
});

test('writing a job twice keeps one event; a cancelled job is removed', async () => {
  const google = fakeGoogle();
  await sync(fakeDb({ jobs: [job()] }), google.client);
  const db = fakeDb({ calendar_id: 'skycar-1', jobs: [job({ starts_at: '2027-02-02T23:30:00+00:00' })] });
  assert.equal((await sync(db, google.client)).failed, 0, 'the first reply was lost');
  assert.deepEqual([...google.calendars.get('skycar-1').values()].map(e => e.start.dateTime), ['2027-02-02T23:30:00+00:00']);
  for (let i = 0; i < 2; i++) assert.equal((await sync(fakeDb({ calendar_id: 'skycar-1', jobs: [job({ action: 'remove', known: true })] }), google.client)).failed, 0);
  assert.equal(google.calendars.get('skycar-1').size, 0);
});

test('a deleted Skycar calendar is made again', async () => {
  const google = fakeGoogle(), db = fakeDb({ calendar_id: 'gone', jobs: [job({ known: true })] });
  assert.equal((await sync(db, google.client)).failed, 0);
  assert.deepEqual([db.saved[0].p_calendar_id, db.saved[0].p_new_calendar, db.saved[0].p_jobs.length], ['skycar-1', true, 1]);
});

test('problems never open up time by mistake', async t => {
  t.mock.method(console, 'warn', () => {});
  const withdrawn = fakeDb({}); assert.equal((await sync(withdrawn, fakeGoogle({ fail: { '/token': 400 } }).client)).failed, 1);
  assert.deepEqual([withdrawn.saved[0].p_status, withdrawn.saved[0].p_busy], ['reconnect', null]);
  const down = fakeDb({}); await sync(down, fakeGoogle({ fail: { '/freeBusy': 503 } }).client);
  assert.deepEqual([down.saved[0].p_status, down.saved[0].p_busy], ['connected', null]);
  const unreadable = fakeDb({}); await sync(unreadable, fakeGoogle({ busy: 'none' }).client);
  assert.equal(unreadable.saved[0].p_busy, null);
  const eventsDown = fakeDb({ calendar_id: 'x', jobs: [job()] }); await sync(eventsDown, fakeGoogle({ fail: { '/events': 500 } }).client);
  assert.equal(eventsDown.saved[0].p_busy.length, 1, 'busy times are kept even if the job could not be added');
  assert.deepEqual(eventsDown.saved[0].p_jobs, []);
  const practice = fakeDb({ practice: true, token: null, jobs: [job()] });
  assert.equal((await syncCalendars({ db: practice, practice: createPracticeCalendar(() => new Date('2027-02-01T00:00:00Z')), appOrigin: origin, env })).failed, 0);
  assert.equal(practice.saved[0].p_busy.length, 6);
});

test('connecting only works for the technician who started it, from Skycar', async t => {
  t.mock.method(console, 'warn', () => {});
  const did = []; let mode = 'on', signedIn = account, connection = null, whole = true;
  const calendar = {
    mode: () => mode, secure: () => true, status: async () => connection,
    account: async expected => { if (expected !== undefined && expected !== signedIn) throw new Error('FORBIDDEN'); return signedIn; },
    consentUrl: state => consentUrl({ clientId: 'client', redirectUri: `${origin}/back`, state }),
    connectPractice: async () => { did.push('practice'); connection = { status: 'connected', practice: true, checked_at: null }; },
    finish: async (who, code) => { did.push([who, code]); return whole; }, check: async () => { did.push('check'); }, disconnect: async () => { did.push('disconnect'); connection = null; },
  };
  const handlers = createGoogleCalendarHandlers(calendar, { origin: { appOrigin: origin, environment: 'staging' }, logger: { info() {}, error() {} } });
  const url = `${origin}/api/v1/technician/google-calendar`;
  const post = (action, headers = {}) => handlers.change(new Request(url, { method: 'POST', body: JSON.stringify({ action }), headers: { origin, 'x-skycar-account': account, ...headers } }));
  assert.equal((await post('connect', { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post('steal')).status, 400);
  const started = await post('connect'), { data } = await started.json(), cookie = started.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  const state = new URL(data.url).searchParams.get('state');
  const back = async (query, sent = cookie.split(';')[0]) => (await handlers.callback(new Request(`${url}/callback?${query}`, { headers: { cookie: sent } }))).headers.get('location').split('=')[1];
  assert.equal(await back(`state=other&code=abc`), 'failed');
  assert.equal(await back(`state=${state}&code=abc`, ''), 'failed');
  assert.equal(await back(`state=${state}&error=access_denied`), 'cancelled');
  signedIn = jobId; assert.equal(await back(`state=${state}&code=abc`), 'failed'); signedIn = account;
  assert.deepEqual(did, []);
  assert.equal(await back(`state=${state}&code=abc`), 'connected');
  whole = false; assert.equal(await back(`state=${state}&code=abc`), 'partial');
  assert.deepEqual(did[0], [account, 'abc']);
  mode = 'practice'; assert.equal((await (await post('connect')).json()).data.connection.practice, true);
  mode = 'off'; assert.equal((await post('connect')).status, 409);
  const read = await (await handlers.read(new Request(url))).json();
  assert.deepEqual([read.data.available, read.data.connection.status], [false, 'connected'], 'can still see and end the connection');
  assert.equal((await post('disconnect')).status, 200); assert.equal(did.at(-1), 'disconnect');
});
