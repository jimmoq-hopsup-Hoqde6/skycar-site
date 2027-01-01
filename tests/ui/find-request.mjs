// Mocked browser acceptance: a request sent without an account is found again in My Jobs, and its tab says when it's the customer's turn.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3261', shots = process.env.SKYCAR_SHOTS, account = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const id = '11111111-1111-4111-8111-111111111111', vehicle = '00000000-0000-4000-8000-000000000001', now = new Date().toISOString();
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3261'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  /** who: signed out, signed in, or a signed-in account that may not see jobs. */
  async function open({ who = 'out', sent = true, state = 'review', cars = [], jobs = [] } = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
    await context.addInitScript(({ id, now, sent }) => {
      sessionStorage.setItem('skycar-opening', '1');
      if (sent) localStorage.setItem('skycar-requests', JSON.stringify([{ id, vehicle: 'White Toyota RAV4', at: Date.parse(now) }]));
    }, { id, now, sent });
    const page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message));
    const live = { state, broken: false };
    const refuse = route => route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Sign in to open your Garage.', fieldErrors: {}, retryable: false } } });
    await page.route('**/api/v1/care/replies', route => route.fulfill({ json: { data: { signed_in: who !== 'out', waiting: false, replies: [] } } }));
    await page.route(`**/api/v1/care/journey/${id}/replies`, route => live.broken ? route.abort() : route.fulfill({ json: { data: { state: live.state, ...(live.pay ? { pay: true } : {}), signed_in: false, waiting: true, replies: [] } } }));
    await page.route('**/api/v1/garage/invoices', route => route.fulfill({ json: { data: { on: false, invoices: [] } }, headers: { 'X-Skycar-Account': account } }));
    await page.route(`**/api/v1/garage/vehicles/${vehicle}/**`, route => route.fulfill({ status: 204, headers: { 'X-Skycar-Account': account } }));
    await page.route('**/api/v1/garage/vehicles?*', route => who === 'out' ? refuse(route) : route.fulfill({ json: { data: { items: route.request().url().includes('archived=true') ? [] : cars, nextCursor: null }, meta: { accountId: account } } }));
    await page.route('**/api/v1/care/requests?*', route => who === 'out' ? refuse(route) : who === 'other' ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
      : route.fulfill({ json: { data: { items: jobs, next_cursor: null, evaluated_at: now } } }));
    const box = page.getByRole('region', { name: 'Your requests' });
    const go = async path => { await page.goto(origin + path); await page.waitForLoadState('networkidle'); };
    const found = async (name, status = 'Waiting for quotes') => {
      await box.getByText('White Toyota RAV4').waitFor();
      if (status) await box.getByText(status, { exact: true }).waitFor();
      assert.equal(await box.count(), 1); assert.equal(await box.getByRole('link').getAttribute('href'), `/care/journey/${id}`);
      const at = await box.boundingBox(); assert.ok(at.y + at.height <= 844, `${name}: on the first screen, without scrolling`);
      for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}px`); }
      if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
    };
    return { context, page, live, box, go, found };
  }
  const car = { id: vehicle, make: 'Toyota', model: 'RAV4', variant: null, year: 2021, registration: 'DEMO01', registration_state: 'SA', year_to: null, body_style: 'suv', colour: 'white', revision: 1, archived_at: null, created_at: now, updated_at: now };
  const job = { id, vehicle_id: vehicle, vehicle_archived: false, service: 'repair', quote_state: 'in_review', assignment_state: 'none', fulfilment_state: null, money_state: null, customer_stage: 'request_received', next_action: 'review_request', responsible_role: 'operations', next_update_at: null, is_overdue: false, created_at: now, updated_at: now, journey_state: 'review' };

  // Signed out: only My Jobs shows it. The other pages stay free of it, and the tab gets a dot when it's the customer's turn.
  {
    const { context, page, live, box, go, found } = await open();
    const tab = page.getByRole('navigation', { name: 'App navigation' });
    for (const path of ['/', '/garage', '/care/start']) { await go(path); assert.equal(await box.count(), 0, `${path} doesn't list requests`); }
    await tab.getByRole('link', { name: 'My Jobs', exact: true }).waitFor();
    await go('/garage/jobs'); await page.getByRole('heading', { name: 'Have an account?' }).waitFor(); await found('jobs-guest');
    // It follows what happens, and still shows when the status can't be read.
    live.state = 'quotes_ready'; await go('/'); await tab.getByRole('link', { name: 'My Jobs, needs you' }).waitFor(); if (shots) await page.screenshot({ path: `${shots}/home-dot.png` });
    await tab.getByRole('link', { name: 'My Jobs, needs you' }).click(); await page.waitForURL('**/garage/jobs'); await found('jobs-guest-quotes', 'Quotes ready');
    // A time that is only held until it's paid is never called confirmed.
    live.state = 'scheduled'; live.pay = true; await go('/garage/jobs'); await found('jobs-guest-unpaid', 'Pay to keep your time'); assert.equal(await page.getByText('Appointment confirmed').count(), 0);
    live.pay = false; await go('/garage/jobs'); await found('jobs-guest-paid', 'Appointment confirmed'); await tab.getByRole('link', { name: 'My Jobs', exact: true }).waitFor();
    live.broken = true; await go('/garage/jobs'); await found('jobs-weak-signal', null); assert.equal(await page.getByText('Waiting for quotes').count(), 0);
    await page.getByRole('region', { name: 'Your requests' }).getByRole('link').click(); await page.waitForURL(`**/care/journey/${id}`);
    await context.close();
  }
  // Signed in, with and without a saved car, and with an account that may not see My Jobs.
  {
    const { context, page, go, found } = await open({ who: 'in', cars: [car] });
    await go('/garage'); await page.getByRole('link', { name: 'Open Toyota RAV4' }).waitFor(); assert.equal(await page.getByRole('region', { name: 'Your requests' }).count(), 0);
    await go('/garage/jobs'); await found('jobs-signed-in'); assert.equal(await page.getByText('No requests yet').count(), 0, 'never says there is nothing');
    await context.close();
    const empty = await open({ who: 'in' }); await empty.go('/garage/jobs'); await empty.found('jobs-signed-in-empty'); await empty.context.close();
    const other = await open({ who: 'other' }); await other.go('/garage/jobs'); await other.page.getByText('The request sent from this device is above.').waitFor(); await other.found('jobs-other-account'); await other.context.close();
  }
  // Already in the account's own list: never shown twice.
  {
    const { context, page, box, go } = await open({ who: 'in', cars: [car], jobs: [job] });
    await go('/garage/jobs'); await page.getByText('Request in review', { exact: true }).waitFor(); assert.equal(await box.count(), 0);
    await context.close();
  }
  // Nothing sent from this phone: nothing extra anywhere.
  {
    const { context, page, box, go } = await open({ who: 'in', cars: [car], sent: false });
    await go('/garage'); await page.getByRole('link', { name: 'Open Toyota RAV4' }).waitFor(); assert.equal(await box.count(), 0);
    await go('/garage/jobs'); await page.getByRole('heading', { name: 'No requests yet' }).waitFor(); assert.equal(await box.count(), 0);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('find-request: ok');
} finally { await browser?.close(); server.kill(); }
