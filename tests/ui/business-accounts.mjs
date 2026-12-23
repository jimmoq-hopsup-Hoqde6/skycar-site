// Built app in a real browser with synthetic API answers: business sign-up, staff approval, and booking a
// job for one of several cars. The switched-off checks use the app's own routes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const origin = 'http://127.0.0.1:3203', off = 'http://127.0.0.1:3204';
const start = (port, business) => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_ACCOUNTS: 'true', FEATURE_BUSINESS: business } });
const servers = [start(3203, 'true'), start(3204, '')];
const account = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const uuid = (letter, n) => `${letter.repeat(8)}-${letter.repeat(4)}-4${letter.repeat(3)}-8${letter.repeat(3)}-${String(n).padStart(12, '0')}`;
const models = [['Toyota', 'Hilux', 'TEST01'], ['Ford', 'Ranger', 'TEST02'], ['Toyota', 'Corolla', null], ['Mazda', 'CX-5', 'TEST04'], ['Kia', 'Cerato', 'TEST05'], ['Isuzu', 'D-Max', 'TEST06']];
const vehicles = models.map(([make, model, registration], n) => ({ id: uuid('b', n), make, model, variant: null, year: 2022, registration, registration_state: 'SA', revision: 1, archived_at: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }));
const job = (n, vehicle, state) => ({ id: uuid('c', n), vehicle_id: vehicles[vehicle].id, vehicle_archived: false, service: 'repair', quote_state: 'in_review', assignment_state: 'none', fulfilment_state: null, money_state: null, customer_stage: 'request_received', next_action: 'review_request', responsible_role: 'operations', created_at: '2026-12-20T12:00:00Z', updated_at: '2026-12-20T12:00:00Z', next_update_at: '2026-12-20T13:00:00Z', is_overdue: false, journey_state: state });
let signedIn = false, business = null, jobsFail = false;
const errors = [];
let browser;
try {
  for (const base of [origin, off]) {
    let ready = false; for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(base)).ok; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } } assert.ok(ready, 'server started');
  }
  // Switched off: no pages, no links, and the API refuses before looking at anything.
  for (const path of ['/business', '/operations/businesses']) assert.equal((await fetch(off + path)).status, 404, path);
  assert.doesNotMatch(await (await fetch(off)).text(), /href="\/business"/);
  assert.match(await (await fetch(origin)).text(), /href="\/business"/);
  for (const [base, shown] of [[off, false], [origin, true]]) assert.equal((await (await fetch(`${base}/privacy`)).text()).includes('For business accounts'), shown);
  for (const path of ['/api/v1/business/account', '/api/v1/operations/business-accounts']) {
    const refused = await fetch(off + path); assert.equal(refused.status, 403); assert.equal((await refused.json()).error.code, 'BUSINESS_CLOSED');
  }

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.route('**/api/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), body = request.postDataJSON?.() ?? null;
    const ok = data => route.fulfill({ json: { data, meta: { accountId: account } } });
    const fail = (status, code, message) => route.fulfill({ status, json: { error: { code, message, fieldErrors: {}, retryable: status >= 500 } } });
    if (url.pathname === '/api/v1/operations/business-accounts') {
      if (request.method() === 'GET') return ok({ businesses: business ? [{ ...business, id: uuid('d', 1), email: 'dealer@example.test', cars: vehicles.length }] : [] });
      assert.equal(body.revision, business.revision);
      business = { ...business, status: body.decision, decision_note: body.note ?? null }; return ok({ status: body.decision });
    }
    if (!signedIn) return fail(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    if (url.pathname === '/api/v1/business/account') {
      if (request.method() === 'POST') business = { ...body, status: 'pending', revision: (business?.revision ?? 0) + 1, submitted_at: '2026-12-23T01:00:00Z', decision_note: null };
      return ok({ email: 'dealer@example.test', business });
    }
    if (url.pathname === '/api/v1/garage/vehicles') return ok({ items: url.searchParams.get('archived') === 'true' ? [] : vehicles, nextCursor: null });
    if (url.pathname === '/api/v1/care/requests' && request.method() === 'GET') {
      if (jobsFail) return fail(503, 'UNAVAILABLE', 'Unavailable');
      assert.equal(url.searchParams.get('limit'), '50');
      // Two pages, newest first: the Hilux has an older finished job behind its current one.
      return url.searchParams.has('cursor') ? ok({ items: [job(2, 0, 'cancelled'), job(3, 1, 'in_progress')], next_cursor: null, evaluated_at: '2026-12-23T01:00:00Z' })
        : ok({ items: [job(1, 0, 'quotes_ready')], next_cursor: 'next', evaluated_at: '2026-12-23T01:00:00Z' });
    }
    return fail(404, 'NOT_FOUND', url.pathname);
  });
  const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
  await mkdir('.garage-qa', { recursive: true });
  const shot = async name => { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no sideways scroll`); await page.screenshot({ path: `.garage-qa/business-${name}.png`, fullPage: true }); };

  // Signed out, the page sends people to the normal account and back.
  await page.goto(`${origin}/business`);
  assert.equal(await page.getByRole('link', { name: 'Create an account' }).getAttribute('href'), '/auth/sign-up?next=%2Fbusiness');
  signedIn = true; await page.reload();
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await page.getByText('Check your ABN. It has 11 digits.').waitFor(); assert.equal(business, null);
  await page.getByLabel('Kind of business').selectOption('dealer');
  for (const [label, value] of [['Business name', 'Example Motors'], ['ABN', '51 824 753 556'], ['Your full name', 'Sam Example'], ['Phone', '0400 000 000']]) await page.getByLabel(label).fill(value);
  assert.equal(await page.locator('.field-error').count(), 0, 'corrected fields clear their messages'); await shot('apply');
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await page.getByRole('heading', { name: 'We’re checking your details' }).waitFor(); assert.equal(business.abn, '51824753556');
  assert.equal(await page.getByRole('link', { name: /^Book a job/ }).count(), 0); await shot('pending');

  // Staff decline with a reason, the business sends it again, and staff approve.
  await page.goto(`${origin}/operations/businesses`);
  await page.getByLabel('Reason, shown to the business').fill('Please use your current ABN.'); await page.getByRole('button', { name: 'Decline' }).click();
  await page.getByText('Example Motors was declined.').waitFor();
  await page.goto(`${origin}/business`); await page.getByText('Please use your current ABN.').waitFor();
  await page.getByRole('button', { name: 'Send for approval' }).click(); await page.getByRole('heading', { name: 'We’re checking your details' }).waitFor();
  await page.goto(`${origin}/operations/businesses`); await page.getByRole('heading', { name: 'Example Motors' }).waitFor(); await shot('review');
  await page.getByRole('button', { name: 'Approve business' }).click(); assert.equal(business.status, 'pending', 'the checks must be ticked first');
  await page.getByLabel(/I checked the ABN/).check(); await page.getByRole('button', { name: 'Approve business' }).click();
  await page.getByText('Example Motors is approved.').waitFor();

  // Every car shows its latest job and can be found and booked.
  await page.goto(`${origin}/business`); await page.getByRole('heading', { name: 'Your cars (6)' }).waitFor();
  const row = name => page.locator('.business-cars li').filter({ hasText: name });
  await row('Hilux').getByRole('link', { name: 'Repair: Quote ready' }).waitFor();
  await row('Ranger').getByRole('link', { name: 'Repair: Service in progress' }).waitFor();
  await row('Corolla').getByText('No jobs yet').waitFor(); await shot('cars');
  await page.getByLabel('Find a car').fill('test04'); assert.equal(await page.locator('.business-cars li').count(), 1);
  await page.getByRole('link', { name: 'Book a job for Mazda CX-5, TEST04' }).click();
  await page.waitForURL(`${origin}/care/request/garage?vehicle=${vehicles[3].id}`);
  await page.getByLabel('Active Garage vehicle').waitFor(); assert.equal(await page.getByLabel('Active Garage vehicle').inputValue(), vehicles[3].id, 'the chosen car is already selected');
  await page.getByLabel('Active Garage vehicle').selectOption(vehicles[2].id);
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForTimeout(500);
  assert.equal(await page.getByLabel('Active Garage vehicle').inputValue(), vehicles[2].id, 'changing the car sticks');
  // Someone else's car, or an old link, falls back to the first car.
  await page.goto(`${origin}/care/request/garage?vehicle=${uuid('e', 1)}`); await page.getByLabel('Active Garage vehicle').waitFor();
  assert.equal(await page.getByLabel('Active Garage vehicle').inputValue(), vehicles[0].id);

  // A failed job list never reads as "no jobs", and signing out hides the cars.
  jobsFail = true; await page.goto(`${origin}/business`); await page.getByRole('heading', { name: 'We couldn’t load your cars' }).waitFor();
  assert.equal(await page.getByText('No jobs yet').count(), 0); jobsFail = false; await page.getByRole('button', { name: 'Try again' }).click(); await row('Hilux').waitFor();
  signedIn = false; await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.getByRole('heading', { name: 'First, sign in' }).waitFor(); assert.equal(await page.locator('.business-cars li').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: business sign-up, approval, several cars, booking for a chosen car, switched-off state');
} finally { await browser?.close(); for (const server of servers) server.kill('SIGTERM'); }
