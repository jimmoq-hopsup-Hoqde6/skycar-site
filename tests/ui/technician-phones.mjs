// Built app in a real browser against a synthetic local Supabase, with practice codes: confirming a number while applying, two-step sign-in, a lost
// number and the staff list. The rules themselves are tested in the database (tests/integration/technician-phones.acceptance.mjs). No text is sent.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { settings } from './technician-settings-mock.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const ids = { sam: '11111111-1111-4111-8111-111111111111', staff: '22222222-2222-4222-8222-222222222222', new: '33333333-3333-4333-8333-333333333333' };
const roles = { [ids.sam]: 'technician', [ids.staff]: 'admin', [ids.new]: 'customer' }, origin = 'http://127.0.0.1:3215';
const phones = { [ids.sam]: { number: '+61400000001', how: null } }, requests = {}, passes = new Map(), devices = new Set();
let latest = null, sessions = 0, application = null; const unexpected = [];
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const person = id => ({ id, aud: 'authenticated', role: 'authenticated', email: `${Object.keys(ids).find(key => ids[key] === id)}@example.test`, factors: [], app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
const session = id => {
  const now = Math.floor(Date.now() / 1000), body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: id, aud: 'authenticated', role: 'authenticated', session_id: `44444444-4444-4444-8444-${String(++sessions).padStart(12, '0')}`, aal: 'aal1', amr: [{ method: 'password', timestamp: now }], iat: now, exp: now + 3600 })}`;
  return { access_token: `${body}.${createHmac('sha256', 'test-only').update(body).digest('base64url')}`, refresh_token: 'r', expires_in: 3600, expires_at: now + 3600, token_type: 'bearer', user: person(id) };
};
const state = id => ({ technician: roles[id] === 'technician', number: phones[id]?.number ?? null, how: phones[id]?.how ?? null, request: requests[id] ?? null });
const confirm = (id, hash) => { if (latest?.hash !== hash || latest.user !== id) return 'wrong';
  if (Object.entries(phones).some(([other, phone]) => other !== id && phone.number === latest.phone)) { requests[id] = { phone: latest.phone, status: 'pending', note: null, proven: true }; return 'taken'; }
  phones[id] = { number: latest.phone, how: 'practice' }; return 'checked'; };
const rpc = {
  care_technician_phone_state: body => state(body.p_actor),
  care_phone_code_start: body => { latest = { user: body.p_actor, phone: body.p_phone, hash: body.p_hash }; return ids.sam; },
  care_phone_code_confirm: body => confirm(body.p_actor, body.p_hash),
  care_phone_ready: body => phones[body.p_actor]?.number === '+61400000002',
  care_sign_in_needed: body => roles[body.p_actor] === 'technician' && passes.get(body.p_session) !== body.p_actor,
  care_sign_in_remembered: body => { const known = devices.has(`${body.p_actor}:${body.p_device}`); if (known) passes.set(body.p_session, body.p_actor); return known; },
  care_sign_in_confirm: body => { const answer = confirm(body.p_actor, body.p_hash); if (answer === 'checked') { passes.set(body.p_session, body.p_actor); if (body.p_device) devices.add(`${body.p_actor}:${body.p_device}`); } return answer; },
  care_technician_phone_ask: body => { requests[body.p_actor] = { phone: '+61400000009', status: 'pending', note: null, proven: false }; return null; },
  care_technician_settings: () => { const { email: _, ...rest } = settings(); return rest; },
  care_technician_photo_state: () => ({ latest: { id: ids.new, status: 'pending', note: null }, live: null, required: false }),
  care_submit_technician_application: body => { application = { ...body.p_payload, id: ids.new, status: 'pending', revision: 1, submitted_at: '2027-01-01T00:00:00Z', decision_note: null }; return { status: 'pending' }; },
  care_list_technician_applications: () => application ? [application] : [],
  care_phone_queue: () => ({ requests: Object.entries(requests).filter(([, item]) => item.status === 'pending').map(([id, item]) => ({ user_id: id, name: id === ids.sam ? 'Synthetic Panel Care' : 'Second Studio (applicant)', phone: item.phone, proven: item.proven, submitted_at: '2027-01-01T00:00:00Z', current: phones[id]?.number ?? null, used_by: item.proven ? 'Synthetic Panel Care' : null })), unchecked: [{ name: 'Older Studio', phone: null }], same_abn: { [ids.new]: ['Synthetic Panel Care'] } }),
  care_phone_decide: body => { assert.equal(body.p_actor, ids.staff); const item = requests[body.p_user]; if (body.p_decision === 'approved') { phones[body.p_user] = { number: item.phone, how: 'staff' }; delete requests[body.p_user]; passes.clear(); devices.clear(); } else requests[body.p_user] = { ...item, status: 'declined', note: body.p_note }; return { status: body.p_decision }; },
};
const stub = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString(), body = text ? JSON.parse(text) : {}, url = new URL(req.url, 'http://stub'), name = url.pathname.split('/rpc/')[1];
  const reply = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const claims = JSON.parse(Buffer.from(req.headers.authorization?.split('.')[1] ?? '', 'base64url').toString() || '{}');
  if (url.pathname === '/auth/v1/token') return body.password === 'synthetic password' ? reply(session(ids[body.email.split('@')[0]])) : reply({ error_code: 'invalid_credentials' }, 400);
  if (url.pathname === '/auth/v1/user') return reply(person(claims.sub));
  if (url.pathname === '/auth/v1/logout') { res.writeHead(204); return res.end(); }
  if (url.pathname === '/rest/v1/user_roles') return reply([{ user_id: claims.sub, role: roles[claims.sub] }]);
  if (url.pathname === '/rest/v1/care_technician_applications') return reply(application ? [application] : []);
  if (name && Object.hasOwn(rpc, name)) return reply(rpc[name](body));
  unexpected.push(url.pathname); return reply({ message: 'not part of this test' }, 500);
});
stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
const supabase = `http://127.0.0.1:${stub.address().port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3215'], { stdio: 'ignore',
  env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_ACCOUNTS: 'true', FEATURE_CARE: 'true', TECHNICIAN_PHONE_CHECK: 'practice', NEXT_PUBLIC_SUPABASE_URL: supabase, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: `sb_secret_${'x'.repeat(24)}` } });
let browser;
try {
  let ready = false; for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } } assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  await mkdir('.garage-qa', { recursive: true });
  const open = async () => { const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage(); page.setDefaultTimeout(10000); return page; };
  const shot = async (page, name) => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no sideways scroll`); await page.screenshot({ path: `.garage-qa/technician-phones-${name}.png`, fullPage: true }); };
  const signIn = async (page, who, next) => { await page.goto(`${origin}/auth/sign-in?next=${encodeURIComponent(next)}`); await page.getByLabel('Email').fill(`${who}@example.test`); await page.getByLabel('Password').fill('synthetic password'); await page.getByRole('button', { name: 'Sign in securely' }).click(); };
  const status = (page, path) => page.evaluate(async url => (await fetch(url)).status, path);
  const shownCode = async page => (await page.getByText(/Practice only, no text was sent/).innerText()).match(/\d{6}/)[0];
  const details = '/technician/profile/details';

  // The password alone opens nothing.
  const sam = await open();
  await signIn(sam, 'sam', details); await sam.getByRole('button', { name: 'Text me a code' }).waitFor(); await sam.getByText('04•• ••• 001').waitFor(); await shot(sam, 'ask');
  assert.deepEqual([await status(sam, '/api/v1/technician/profile'), await status(sam, '/api/v1/technician/phone'), await status(sam, '/api/v1/technician/jobs')], [401, 401, 401]);
  await sam.getByRole('button', { name: 'Text me a code' }).click(); const code = await shownCode(sam);
  await sam.getByLabel('6-digit code').fill(code === '000000' ? '000001' : '000000'); await sam.getByRole('button', { name: 'Continue' }).click(); await sam.getByText('That code isn’t right.').waitFor(); assert.equal(await status(sam, '/api/v1/technician/profile'), 401);
  await sam.getByLabel('6-digit code').fill(code); await shot(sam, 'code'); await sam.getByRole('button', { name: 'Continue' }).click();
  await sam.waitForURL(`${origin}${details}`); await sam.getByText('0400 000 001').waitFor(); await sam.getByText('✓ confirmed').waitFor(); await sam.getByRole('button', { name: 'Change my number' }).click(); await shot(sam, 'profile');
  // The same phone is remembered, another one isn't.
  await sam.goto(`${origin}/auth/sign-out`); await sam.getByRole('button', { name: 'Sign out on this device' }).click(); await sam.waitForURL(/sign-in/);
  await signIn(sam, 'sam', details); await sam.waitForURL(`${origin}${details}`); await sam.getByText('✓ confirmed').waitFor();
  const other = await open(); await signIn(other, 'sam', details);
  // Who no longer has the number asks staff.
  await other.getByRole('button', { name: 'I don’t have this number any more' }).click(); await other.getByLabel('New mobile number').fill('0400 000 009'); await shot(other, 'lost'); await other.getByRole('button', { name: 'Ask Skycar to change it' }).click();
  await other.getByText('Skycar is checking your new number.').waitFor(); assert.equal(await status(other, '/api/v1/technician/profile'), 401);

  // Applying: the code first. Someone else's number goes to staff.
  const applicant = await open(); await signIn(applicant, 'new', '/technician/apply');
  await applicant.getByLabel('Mobile number').fill('0400 000 001');
  for (const [label, value] of [['Your full name', 'Alex Example'], ['Business name', 'Second Studio'], ['ABN', '51 824 753 556'], ['What you do', 'Mobile bumper and scratch repair'], ['Postcodes you’ll travel to', '5000'], ['Insurance company', 'Example Insurance'], ['Policy number', 'PL-1'], ['Insured until', '2099-12-31']]) await applicant.getByLabel(label).fill(value);
  await applicant.getByLabel('Scratch and dent repair').check();
  await applicant.getByRole('button', { name: 'Send application' }).click(); await applicant.getByText('Confirm your mobile number with the code first.').waitFor(); assert.equal(application, null);
  const prove = async () => { await applicant.getByRole('button', { name: 'Text me a code' }).click(); await applicant.getByLabel('6-digit code').fill(await shownCode(applicant)); await applicant.getByRole('button', { name: 'Confirm number' }).click(); };
  await prove(); await applicant.getByText('0400 000 001 is waiting for Skycar.').waitFor(); await shot(applicant, 'taken');
  await applicant.getByLabel('Mobile number').fill('0400 000 002'); delete requests[ids.new]; await prove(); await applicant.getByText('✓ Number confirmed').waitFor();
  await applicant.getByRole('button', { name: 'Send application' }).click(); await applicant.getByRole('heading', { name: 'We’re reviewing your application' }).waitFor(); assert.equal(application.phone, '0400 000 002');

  // Staff: an ABN used twice, and the lost number.
  const desk = await open(); await signIn(desk, 'staff', '/operations/technicians');
  await desk.getByText('Same ABN as Synthetic Panel Care.').waitFor(); await desk.getByRole('heading', { name: 'Mobile numbers' }).waitFor(); await desk.getByText('Older Studio').waitFor(); await shot(desk, 'staff');
  const waiting = desk.getByRole('article', { name: 'Number from Synthetic Panel Care' });
  await waiting.getByRole('button', { name: 'Approve number' }).click(); assert.ok(requests[ids.sam], 'the call must be ticked first');
  await waiting.getByLabel(/I called the number/).check(); await waiting.getByRole('button', { name: 'Approve number' }).click(); await waiting.waitFor({ state: 'detached' });
  await sam.reload(); await sam.getByRole('link', { name: 'Sign in as a technician' }).waitFor(); assert.equal(await status(sam, '/api/v1/technician/profile'), 401, 'the old phone is signed out');
  await signIn(sam, 'sam', details); await sam.getByText('04•• ••• 009').waitFor();
  console.log('PASS: password plus code, nothing opens without it, remembered phone, lost number, applying with a confirmed number, a taken number, staff list');
} finally { await browser?.close(); server.kill('SIGTERM'); await new Promise(resolve => stub.close(resolve)); }
