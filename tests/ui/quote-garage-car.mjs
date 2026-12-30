// A customer with a saved car skips the scan, and a scanned car can be added to the Garage. The Garage is answered in the browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const shots = process.env.EVIDENCE, origin = 'http://127.0.0.1:3213';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3213'], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: 'practice', FEATURE_ACCOUNTS: 'true' } });
let browser;
try {
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok; } catch {} if (!up) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(up, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [], accountId = 'aaaaaaaa-0000-4000-8000-000000000001', photo = 'public/images/quote-car-front.webp';
  const row = (id, car) => ({ id: `00000000-0000-4000-8000-00000000000${id}`, variant: null, year_to: null, body_style: null, colour: null, revision: 1, archived_at: null, created_at: '2026-12-23T00:00:00Z', updated_at: '2026-12-23T00:00:00Z', ...car });
  /** `cars` null is a signed-out visitor. */
  const open = async (path, cars) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
    const garage = { cars, added: [], filled: [], failNext: false };
    await page.route('**/api/v1/garage/**', async route => {
      const request = route.request();
      if (!garage.cars) return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Sign in.' } } });
      if (request.url().includes('/photo') || request.url().includes('/history')) return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'None.' } } });
      if (request.method() === 'GET') return route.fulfill({ json: { data: { items: garage.cars, nextCursor: null }, meta: { accountId } } });
      if (request.method() === 'PATCH') { garage.filled.push({ url: request.url(), account: request.headers()['x-skycar-account'], car: request.postDataJSON() }); return route.fulfill({ json: { data: {}, meta: { accountId } } }); }
      garage.added.push({ key: request.headers()['idempotency-key'], account: request.headers()['x-skycar-account'], car: request.postDataJSON() });
      if (garage.failNext) { garage.failNext = false; return route.fulfill({ status: 503, json: { error: { code: 'TEMPORARILY_UNAVAILABLE', message: 'Later.', retryable: true } } }); }
      const saved = row(9, request.postDataJSON()); garage.cars = [...garage.cars, saved];
      return route.fulfill({ status: 201, json: { data: saved, meta: { accountId } } });
    });
    const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
    await page.route('**/api/v1/care/guest-requests', route => route.fulfill({ status: 201, json: { data: { id: 'bbbbbbbb-0000-4000-8000-000000000001', stage: 'request_received', created_at: '2026-12-23T00:00:00Z' } } }));
    await page.goto(origin + path); return { page, garage };
  };
  const shot = async (page, name) => {
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`);
  };
  const heading = (page, name) => page.getByRole('heading', { level: 1, name }).waitFor();
  const scan = page => page.locator('.car-photo-actions .cam-library input').setInputFiles(photo);
  const add = page => page.getByRole('button', { name: 'Add to your Garage for quick checkout' });
  const glc = { make: 'Mercedes-Benz', model: 'GLC', year: 2015, year_to: 2019, registration: 'TEST123', registration_state: 'SA', body_style: 'suv', colour: 'white' };
  const byHand = { make: 'Mazda', model: '3', year: 2014, registration: null, registration_state: null };

  // A saved car goes straight to the damage, in its own style and colour. Damage photos are still needed.
  const { page, garage } = await open('/care/quote?for=scratch', [row(1, glc), row(2, byHand)]);
  await heading(page, 'Which car is it?'); await shot(page, '8-garage-pick');
  await page.getByRole('button', { name: /2015–2019 Mercedes-Benz GLC, white/ }).click();
  await heading(page, 'Where’s the damage?');
  assert.equal(await page.locator('.ev-scene [data-colour="white"]').count(), 1); assert.equal(await page.locator('.vehicle-types').count(), 0);
  await page.locator('label', { hasText: 'Panel or area' }).locator('select').selectOption('right-front-door');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.locator('#quote-status', { hasText: 'Add a photo of the' }).waitFor();
  // A car saved without its type and colour: both are asked for, and it keeps its name.
  await page.getByRole('button', { name: 'Change car' }).click(); await page.getByRole('button', { name: '2014 Mazda 3' }).click();
  await heading(page, 'What does your car look like?'); await page.getByText('2014 Mazda 3', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Hatchback', exact: true }).click(); await page.getByLabel('Colour').selectOption('red'); await page.getByRole('button', { name: 'Choose the damage' }).click();
  await page.locator('.car-known', { hasText: '2014 Mazda 3, red' }).waitFor(); assert.equal(await page.locator('.ev-scene [data-colour="red"]').count(), 1); assert.equal(garage.added.length, 0);
  // What was missing is kept on the Garage car. The car that already had a type and colour wasn't touched.
  for (let wait = 0; !garage.filled.length && wait < 50; wait++) await page.waitForTimeout(100);
  assert.equal(garage.filled.length, 1); assert.match(garage.filled[0].url, /000000000002$/); assert.equal(garage.filled[0].account, accountId);
  assert.deepEqual(garage.filled[0].car, { ...byHand, variant: null, year_to: null, body_style: 'hatch', colour: 'red', expected_revision: 1 });

  // Cleaning with a saved car: straight to the inside photos.
  const clean = (await open('/care/scan?for=cleaning', [row(1, glc)])).page;
  await clean.getByRole('button', { name: /Mercedes-Benz GLC/ }).click(); await clean.getByRole('heading', { name: 'Show us the inside' }).waitFor();
  assert.equal(await clean.getByLabel('Your car', { exact: true }).inputValue(), '2015–2019 Mercedes-Benz GLC, white (SUV)', 'the plate stays private');

  // Signed in, nothing saved: scan, then add. A failed save is retried with the same key.
  const first = await open('/care/quote', []);
  await scan(first.page); await heading(first.page, '2015–2019 Mercedes-Benz GLC, white'); await shot(first.page, '9-garage-add');
  first.garage.failNext = true; await add(first.page).click(); await first.page.getByRole('alert').filter({ hasText: 'We couldn’t add your car' }).waitFor();
  await add(first.page).click(); await first.page.getByText('Added to your Garage').waitFor();
  assert.equal(await first.page.getByRole('button', { name: 'Use this photo in your Garage' }).count(), 0, 'practice mode never sends the photo');
  const [failed, saved] = first.garage.added;
  assert.equal(failed.key, saved.key); assert.equal(saved.account, accountId); assert.deepEqual(saved.car, { ...glc, variant: null });
  await first.page.getByRole('button', { name: 'Yes, choose the damage' }).click();
  await first.page.getByRole('button', { name: 'Change car' }).click(); await heading(first.page, 'Which car is it?');
  await scan(first.page); await heading(first.page, '2015–2019 Mercedes-Benz GLC, white'); assert.equal(await add(first.page).count(), 0, 'not offered twice');

  // Signed out: no offer in the way of booking, then one after the request, and the car waits in the Garage after signing in.
  const out = await open('/care/scan?for=cleaning', null);
  await scan(out.page); await out.page.getByRole('button', { name: 'Yes, that’s my car' }).waitFor(); assert.equal(await add(out.page).count(), 0);
  await out.page.getByRole('button', { name: 'Yes, that’s my car' }).click();
  await out.page.getByRole('heading', { name: 'Show us the inside' }).waitFor();
  const next = out.page.locator('.guest-flow-actions button[type=submit]');
  await next.click(); await out.page.getByLabel('Suburb').fill('Adelaide'); await out.page.locator('input[name=postcode]').fill('5000'); await next.click();
  await out.page.getByLabel('Name').fill('Test Person'); await out.page.locator('input[name=email]').fill('test@skycar.example'); await out.page.locator('input[name=phone]').fill('0400000000');
  await out.page.locator('input[name=consent]').check(); await next.click();
  await out.page.getByRole('heading', { name: 'Your request is in.' }).waitFor();
  const signIn = out.page.getByRole('link', { name: 'Sign in or create an account' }); await signIn.waitFor(); await shot(out.page, '10-garage-after');
  assert.equal(await signIn.getAttribute('href'), '/auth/sign-in?next=%2Fgarage');
  out.garage.cars = []; await out.page.goto(`${origin}/garage`);
  await add(out.page).click(); await out.page.locator('.vehicle-card', { hasText: 'GLC' }).waitFor();
  await out.page.locator('.vehicle-identity .muted', { hasText: '2015–2019' }).waitFor(); await add(out.page).waitFor({ state: 'detached' }); await shot(out.page, '11-garage');
  assert.deepEqual(errors, []);
  console.log('PASS: a saved car skips the scan, and a scanned car can be added to the Garage once');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
