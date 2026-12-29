// Built app in a real browser against a synthetic local Supabase: the phone code for staff sign-in, on and off.
// Not proof of the hosted Supabase service, which checks the real codes.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const staff = '22222222-2222-4222-8222-222222222222', phoneId = '33333333-3333-4333-8333-333333333333';
const email = 'staff@example.test', GOOD = '246810', on = 'http://127.0.0.1:3197', off = 'http://127.0.0.1:3198';
let password = 'staff synthetic password', factors = [], links = 0; const sent = [];
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const person = () => ({ id: staff, aud: 'authenticated', role: 'authenticated', email, factors, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
function session(amr, aal = 'aal1') {
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: staff, aud: 'authenticated', role: 'authenticated', email, aal, amr, iat: now, exp: now + 3600 })}`;
  return { access_token: `${body}.${createHmac('sha256', 'test-only').update(body).digest('base64url')}`, refresh_token: 'r', expires_in: 3600, expires_at: now + 3600, token_type: 'bearer', user: person() };
}
const used = method => ({ method, timestamp: Math.floor(Date.now() / 1000) });
const stub = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString(), body = text ? JSON.parse(text) : {}, path = new URL(req.url, 'http://stub').pathname;
  const reply = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const bearer = req.headers.authorization?.split(' ')[1]?.split('.')[1];
  const claims = bearer ? JSON.parse(Buffer.from(bearer, 'base64url')) : null;
  if (path === '/auth/v1/token') return body.password === password ? reply(session([used('password')])) : reply({ error_code: 'invalid_credentials' }, 400);
  if (path === '/auth/v1/verify') return reply(session([used('otp')]));
  if (path === '/auth/v1/user') {
    if (req.method === 'PUT') { if (factors.length && claims.aal !== 'aal2') return reply({ code: 403, error_code: 'insufficient_aal', msg: 'private' }, 403); password = body.password; }
    return reply(person());
  }
  if (path === '/auth/v1/factors') { factors = [{ id: phoneId, factor_type: 'totp', status: 'unverified' }]; return reply({ id: phoneId, type: 'totp', totp: { secret: 'SYNTHETICKEY', uri: 'otpauth://totp/Skycar:staff?secret=SYNTHETICKEY', qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path d="M0 0h9v9z"/></svg>' } }); }
  if (path.endsWith('/challenge')) return reply({ id: 'c', type: 'totp', expires_at: 9999999999 });
  if (path === `/auth/v1/factors/${phoneId}/verify`) {
    if (body.code !== GOOD) return reply({ code: 422, error_code: 'mfa_verification_failed', msg: 'private' }, 422);
    factors = [{ id: phoneId, factor_type: 'totp', status: 'verified' }]; return reply(session([...claims.amr, used('totp')], 'aal2'));
  }
  if (path === '/auth/v1/logout') { res.writeHead(204); return res.end(); }
  if (path === '/auth/v1/admin/generate_link') return reply({ ...person(), email_confirmed_at: '2026-01-01T00:00:00Z', hashed_token: `synthetic_token_value_${++links}`, verification_type: 'recovery' });
  if (path === '/resend/emails') { sent.push(body.text.match(/http\S+/)[0]); return reply({ id: 'e' }); }
  if (path === '/rest/v1/rpc/account_email_take') return reply('ok');
  if (path === '/rest/v1/user_roles') return reply([{ user_id: staff, role: 'admin' }]);
  if (path === '/rest/v1/rpc/care_list_technician_applications' || path === '/rest/v1/rpc/care_technician_photo_queue') return reply([]);
  return reply({ message: `Unexpected ${path}` }, 500);
});
stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
const start = (port, twoStep) => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore',
  env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_ACCOUNTS: 'true', FEATURE_CARE: 'true', FEATURE_BUSINESS: 'true', FEATURE_STAFF_TWO_STEP: twoStep, NODE_OPTIONS: `--require ${new URL('./support/resend-stub.cjs', import.meta.url).pathname}`, TEST_RESEND_URL: `http://127.0.0.1:${stub.address().port}`, RESEND_API_KEY: 're_synthetic_only', NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${stub.address().port}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: `sb_secret_${'x'.repeat(24)}` } });
const servers = [start(3197, 'true'), start(3198, 'false')];
let browser;
try {
  for (const base of [on, off]) { let ready = false; for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(base)).ok; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } } assert.ok(ready, 'server started'); }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  await mkdir('.garage-qa', { recursive: true });
  const open = async () => { const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage(); page.setDefaultTimeout(10000); return page; };
  const shot = async (page, name) => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no sideways scroll`); await page.screenshot({ path: `.garage-qa/two-step-${name}.png`, fullPage: true }); };
  const signIn = async (page, base) => { await page.goto(`${base}/auth/sign-in?next=%2Foperations%2Ftechnicians`); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(password); await page.getByRole('button', { name: 'Sign in securely' }).click(); };
  const status = (page, path) => page.evaluate(async url => { const answer = await fetch(url); return [answer.status, (await answer.json()).error?.code]; }, path);
  const staffPages = ['/api/v1/operations/care', '/api/v1/operations/dashboard', '/api/v1/operations/technician-applications', '/api/v1/operations/technician-photos', '/api/v1/operations/memberships', '/api/v1/operations/reserves', '/api/v1/operations/vouchers', '/api/v1/operations/business-accounts'];

  // Switched off: signing in works as before.
  const plain = await open(); await signIn(plain, off); await plain.waitForURL(`${off}/operations/technicians`);
  assert.deepEqual(await status(plain, '/api/v1/operations/technician-applications'), [200, undefined]);

  // Switched on: a password alone opens nothing, not even the phone set-up.
  const page = await open(); await signIn(page, on);
  await page.getByRole('heading', { name: 'First, show it’s you' }).waitFor(); await shot(page, 'email');
  for (const path of staffPages) assert.deepEqual(await status(page, path), [403, 'TWO_STEP_REQUIRED'], path);

  // The emailed link, a new password, then the phone.
  await page.getByRole('link', { name: 'Email me a link' }).click(); await page.getByLabel('Email').fill(email); await page.getByRole('button', { name: 'Email me a reset link' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor(); for (let i = 0; i < 100 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 50));
  await page.goto(sent[0]); await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password').fill('a different long password'); await page.getByRole('button', { name: 'Save password and continue' }).click();
  await page.getByRole('button', { name: 'Set up my phone' }).click();
  await page.getByText('SYNTHETICKEY').waitFor(); await page.waitForFunction(() => document.querySelector('.auth-code-picture')?.naturalWidth > 0);
  assert.match(await page.getByRole('link', { name: 'open your codes app' }).getAttribute('href'), /^otpauth:/); await shot(page, 'set-up');
  await page.getByLabel(/6-digit code/).fill('000000'); await page.getByRole('button', { name: 'Continue' }).click(); await page.getByText('That code didn’t work.').waitFor();
  assert.equal((await status(page, staffPages[0]))[1], 'TWO_STEP_REQUIRED');
  await page.getByLabel(/6-digit code/).fill(GOOD); await page.getByRole('button', { name: 'Continue' }).click(); await page.waitForURL(`${on}/operations/care`);
  assert.deepEqual(await status(page, '/api/v1/operations/technician-applications'), [200, undefined]);

  // Next time: password, then code, then the page they wanted.
  const later = await open(); await signIn(later, on); await later.getByLabel(/6-digit code/).waitFor(); await shot(later, 'code');
  assert.equal((await status(later, staffPages[2]))[1], 'TWO_STEP_REQUIRED');
  await later.getByLabel(/6-digit code/).fill(GOOD); await later.getByRole('button', { name: 'Continue' }).click(); await later.waitForURL(`${on}/operations/technicians`);

  // A forgotten password asks for the code before the new password.
  const forgot = await open(); await forgot.goto(sent[0]); await forgot.getByRole('button', { name: 'Continue' }).click();
  await forgot.getByLabel(/6-digit code/).fill(GOOD); await forgot.getByRole('button', { name: 'Continue' }).click();
  await forgot.getByLabel('New password').fill('yet another long password'); await forgot.getByRole('button', { name: 'Save password and continue' }).click();
  await forgot.waitForURL(`${on}/operations/care`); assert.equal(password, 'yet another long password');
  console.log('PASS: staff phone code: switched off, refused without it, set-up by emailed link, wrong code, sign-in, forgotten password');
} finally { await browser?.close(); for (const server of servers) server.kill('SIGTERM'); await new Promise(resolve => stub.close(resolve)); }
