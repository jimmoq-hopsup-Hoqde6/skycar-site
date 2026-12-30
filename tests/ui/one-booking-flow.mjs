// One way to book (docs/ONE_BOOKING_FLOW.md): the Garage and My Jobs lead to the same photo flow as "Book a service", with the
// Garage car already chosen. The Garage is answered in the browser; the request goes through the real request handler.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { coverageRoute } from './support/coverage-fixture.mjs';
import { guestHandler } from '../../src/server/care/guest-http.mjs';
import { GuestError } from '../../src/domain/care/guest.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3256', shots = process.env.EVIDENCE, photo = 'public/images/quote-car-front.webp';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3256'], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: 'practice', FEATURE_ACCOUNTS: 'true' } });
let browser;
try {
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(up, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [], accountId = 'aaaaaaaa-0000-4000-8000-000000000001', receiptId = 'bbbbbbbb-0000-4000-8000-000000000001';
  const row = (id, car) => ({ id: `00000000-0000-4000-8000-00000000000${id}`, variant: null, year_to: null, body_style: null, colour: null, revision: 1, archived_at: null, created_at: '2026-12-23T00:00:00Z', updated_at: '2026-12-23T00:00:00Z', ...car });
  const cars = [row(1, { make: 'Mercedes-Benz', model: 'GLC', year: 2015, year_to: 2019, registration: 'TEST123', registration_state: 'SA', body_style: 'suv', colour: 'white' }), row(2, { make: 'Mazda', model: '3', year: 2014, registration: null, registration_state: null, body_style: 'hatch', colour: 'red' })];
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
    const page = await context.newPage(), sent = [];
    page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/v1/garage/**', route => new URL(route.request().url()).pathname.endsWith('/vehicles')
      ? route.fulfill({ json: { data: { items: cars, nextCursor: null }, meta: { accountId } } }) : route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'None.' } } }));
    await page.route('**/api/v1/care/requests?*', route => route.fulfill({ json: { data: { items: [], next_cursor: null, evaluated_at: new Date().toISOString() } } }));
    const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
    const server = { refuse: null };
    await page.route('**/api/v1/care/guest-requests', async route => {
      const request = route.request();
      const handle = guestHandler({ enabled: () => true, save: async (key, payload, _request, photos, _areas, _checks, _saved, _cleaning, _other, vehicleId) => {
        if (vehicleId && server.refuse) throw new GuestError(server.refuse);
        sent.push({ key, payload, photos: photos.length, vehicleId });
        return { id: receiptId, stage: 'request_received', created_at: new Date().toISOString() };
      } });
      const result = await handle(new Request(request.url(), { method: 'POST', headers: { ...request.headers(), origin }, body: request.postDataBuffer() }));
      return route.fulfill({ status: result.status, json: await result.json() });
    });
    return { page, sent, server };
  };
  const shot = async (page, name) => {
    for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}`); }
    if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); }
  };
  const next = page => page.locator('.guest-flow-actions button[type=submit]');
  const mark = async page => {
    await page.getByRole('heading', { level: 1, name: 'Where’s the damage?' }).waitFor();
    await page.locator('label', { hasText: 'Panel or area' }).locator('select').selectOption('right-front-door');
    const input = page.locator('.cam-library input'); if (!await input.count()) await page.locator('.photo-box').click();
    await input.setInputFiles(photo); await page.getByText('Your photo is ready.').waitFor();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
  };

  // Garage, request care, scratch repair, pick the car, mark the damage, add the photo, send.
  const { page, sent } = await open();
  await page.goto(`${origin}/garage`); await page.locator('.garage-quick-actions').getByRole('link', { name: 'Request car care' }).click();
  await page.waitForURL('**/care/start'); await page.getByRole('heading', { level: 1, name: 'How can we help?' }).waitFor(); await shot(page, '1-start');
  await page.getByRole('link', { name: 'Scratch repair' }).click();
  await page.getByRole('heading', { level: 1, name: 'Which car is it?' }).waitFor(); await page.getByRole('button', { name: /Mercedes-Benz GLC/ }).click();
  await mark(page); await page.getByLabel('Suburb', { exact: true }).fill('Adelaide'); await page.getByLabel('Postcode', { exact: true }).fill('5000');
  await page.getByRole('button', { name: 'See my estimate' }).click(); await page.getByRole('button', { name: 'Send to technicians' }).click();
  await page.getByText('From your Garage. You’ll find this booking in My Jobs.').waitFor(); await shot(page, '3-check');
  assert.equal(await page.getByLabel('Your car', { exact: true }).getAttribute('readonly'), '', 'the Garage car can’t be typed over');
  const details = async (page, email) => {
    await next(page).click();
    if (await page.locator('input[name=suburb]').isVisible()) { await page.locator('input[name=suburb]').fill('Adelaide'); await page.locator('input[name=postcode]').fill('5000'); await next(page).click(); }
    await page.getByRole('heading', { name: 'How can we reach you?' }).waitFor();
    await page.locator('input[name=name]').fill('Synthetic Tester'); await page.locator('input[name=phone]').fill('0400000000');
    assert.equal(await page.locator('input[name=email]').count(), email ? 1 : 0);
    await page.locator('input[name=consent]').check();
  };
  await details(page, false); await shot(page, '4-contact'); await next(page).click();
  await page.getByText('To come back, open My Jobs.', { exact: false }).waitFor(); await shot(page, '5-sent');
  assert.deepEqual([sent.length, sent[0].vehicleId, sent[0].photos, 'email' in sent[0].payload], [1, cars[0].id, 1, false]);
  assert.match(sent[0].payload.description, /^Car: .*GLC, white/); assert.ok(!JSON.stringify(sent).includes('TEST123'), 'the plate stays private');

  // A chosen car skips the picking: from its "Book car care", and the phone's Back button returns to "How can we help?".
  const chosen = await open();
  await chosen.page.goto(`${origin}/care/request/garage?vehicle=${cars[1].id}`); await chosen.page.waitForURL(`**/care/start?car=${cars[1].id}`);
  await chosen.page.getByRole('link', { name: 'Dent repair' }).click(); await chosen.page.locator('.car-known', { hasText: 'Mazda 3' }).waitFor(); await shot(chosen.page, '2-damage');
  await chosen.page.goBack(); await chosen.page.getByRole('heading', { level: 1, name: 'How can we help?' }).waitFor();
  await chosen.page.getByRole('link', { name: 'Detailing' }).click(); await chosen.page.getByRole('heading', { name: 'Show us the inside' }).waitFor();
  assert.match(await chosen.page.getByLabel('Your car', { exact: true }).inputValue(), /Mazda 3/); await shot(chosen.page, '6-cleaning');
  await chosen.page.goBack(); await chosen.page.getByRole('heading', { level: 1, name: 'How can we help?' }).waitFor();
  await chosen.page.getByRole('link', { name: 'Car cleaning' }).click(); await chosen.page.getByLabel('Add photos of the inside').setInputFiles([photo, photo]); await chosen.page.getByText('2/3').waitFor();
  // The sign-in ends halfway: nothing is lost, and the request can go without the account.
  await details(chosen.page, false); chosen.server.refuse = 'UNAUTHENTICATED'; await next(chosen.page).click();
  await chosen.page.getByRole('alert').filter({ hasText: 'You’ve been signed out' }).waitFor(); await shot(chosen.page, '7-signed-out');
  await chosen.page.locator('input[name=email]').fill('one-flow@example.com'); await next(chosen.page).click();
  await chosen.page.getByRole('heading', { name: 'Your request is in.' }).waitFor();
  assert.deepEqual([chosen.sent.length, chosen.sent[0].vehicleId, chosen.sent[0].photos, chosen.sent[0].payload.email], [1, undefined, 2, 'one-flow@example.com']);

  // A car that isn't in the Garage: the ordinary start, never someone else's car. A broken address is ignored.
  const wrong = await open(); await wrong.page.goto(`${origin}/care/quote?for=scratch&car=00000000-0000-4000-8000-000000000009`);
  await wrong.page.getByRole('heading', { level: 1, name: 'Which car is it?' }).waitFor();
  await wrong.page.goto(`${origin}/care/request/garage?vehicle=nonsense`); assert.equal(new URL(wrong.page.url()).pathname + new URL(wrong.page.url()).search, '/care/start');
  // Every other old address opens the same start.
  for (const old of ['/care/request', '/care/request?service=cleaning', '/care/request?service=repair']) { await wrong.page.goto(origin + old); assert.equal(new URL(wrong.page.url()).pathname, '/care/start', old); }
  // My Jobs.
  await wrong.page.goto(`${origin}/garage/jobs`); await wrong.page.getByRole('link', { name: 'Start a repair or cleaning request' }).click(); await wrong.page.waitForURL('**/care/start');
  assert.deepEqual(errors, []);
  console.log('PASS: every place to book opens the same photo flow, with the Garage car filled in and the booking saved to it');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
