// The technician's level (D-048): the card in the inbox, the page, and the level on a customer's price (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { mockSettings } from './technician-settings-mock.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3272, origin = `http://127.0.0.1:${PORT}`, shots = process.env.LEVEL_SHOTS || '.garage-qa', uuid = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const account = uuid('b'), expert = uuid('c'), id = uuid(1);
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo' } });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready, 'server started');
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  const page = await context.newPage(), errors = []; page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
  const fits = async () => { for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scrolling at ${width}`); } };
  const needs = [{ jobs: 10, ratings: 3, average: 4.5 }, { jobs: 50, ratings: 5, average: 4.8 }];
  let own = { level: 1, jobs: 6, ratings: 2, average: 4.9, needs, perks: { rush: false, instant: false } }, status = 404;
  await page.route(/\/api\/v1\/technician\//, route => {
    const path = new URL(route.request().url()).pathname, headers = { 'X-Skycar-Account': account };
    if (path.endsWith('/level')) return status === 200 ? route.fulfill({ headers, json: { data: own } }) : route.fulfill({ status, json: { error: { message: status === 404 ? 'Technician levels aren’t open yet.' : 'Your level could not be loaded. Please try again.', retryable: false } } });
    if (path.endsWith('/jobs')) return route.fulfill({ headers, json: { data: { profile: { expert_id: expert, business_name: 'Coastline Paint Repair', description: 'Mobile paint repairs.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' }, jobs: [], has_more: false } } });
    return route.fulfill({ status: 404, json: { error: { message: 'Not part of this test', retryable: false } } });
  });
  await mockSettings(page, account);

  // ---- Switched off: the profile has no card, the page says so. ----
  const asked = page.waitForResponse('**/technician/level'); await page.goto(`${origin}/technician/profile`); await asked;
  await page.getByRole('heading', { name: 'Settings' }).waitFor(); assert.equal(await page.locator('.level-card').count(), 0);
  await page.goto(`${origin}/technician/level`); await page.getByText('Technician levels aren’t open yet.').waitFor();

  // ---- On: one card that says what is next, and opens the page. ----
  status = 200; await page.goto(`${origin}/technician/profile`);
  const card = page.locator('.level-card'); await card.getByText('Pro Technician next: 4 more finished jobs, 1 more customer rating.').waitFor(); await fits(); await card.screenshot({ path: `${shots}/level-card.png` });
  await card.click(); await page.getByRole('heading', { name: 'Skycar Technician', exact: true }).waitFor();
  await page.getByText('To become a Pro Technician, you need').waitFor(); await page.getByText('50 finished jobs, 5 ratings and an average of 4.8 stars.').waitFor();
  assert.equal(await page.getByText(/24-hour jobs|instant payout/).count(), 0, 'nothing promised that is switched off');
  await page.getByText('Saying no to a job never lowers your level', { exact: false }).waitFor(); await fits(); await page.screenshot({ path: `${shots}/level-start.png`, fullPage: true });

  // ---- The top, with its perks. ----
  own = { ...own, level: 3, jobs: 54, ratings: 31, average: 4.9, perks: { rush: true, instant: true } }; await page.reload();
  await page.getByText('You’ve reached the highest level.', { exact: false }).waitFor(); await page.getByText('One free instant payout a week').waitFor(); await page.getByText('You see 24-hour jobs before other technicians').waitFor();
  await fits(); await page.screenshot({ path: `${shots}/level-top.png`, fullPage: true });

  // ---- A weak signal: try again works. ----
  status = 503; await page.reload(); const again = page.getByRole('button', { name: 'Try again' }); await again.waitFor(); status = 200; await again.click(); await page.getByText('You’re here').waitFor();

  // ---- The customer sees the level on the price, and nothing for a first-level technician. ----
  const quote = (n, name, extra) => ({ id: uuid(n), expert_id: uuid(n), expert_name: name, expert_description: 'Mobile paint repairs.', scope_summary: 'Repair: Front bumper.', total_price_cents: 63250, currency: 'AUD', status: 'issued', expires_at: '2099-01-01T00:00:00Z', starts_at: null, ends_at: null, ...extra });
  await page.route(/\/api\/v1\/care\//, route => new URL(route.request().url()).pathname.endsWith(id) ? route.fulfill({ headers: { 'X-Skycar-Account': `guest:${id}` }, json: { data: { id, kind: 'guest', state: 'quotes_ready', revision: 1,
    request: { vehicle: 'Mazda 3 2021', service: 'repair', description: 'Scratch along the front bumper', created_at: '2027-01-11T00:00:00Z' }, details: { name: 'Sam Example', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' },
    quotes: [quote(5, 'Top Paint', { level: 3 }), quote(6, 'Pro Paint', { level: 2 }), quote(7, 'New Paint', {})], selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' } } } })
    : route.fulfill({ status: 503, json: { error: { message: 'Not part of this test', retryable: false } } }));
  await page.goto(`${origin}/care/journey/${id}`);
  const price = name => page.getByRole('article', { name: `Quote from ${name}` });
  await price('Top Paint').getByText('Top technician', { exact: true }).waitFor(); await price('Pro Paint').getByText('Pro technician', { exact: true }).waitFor();
  assert.equal(await price('New Paint').locator('.journey-top').count(), 0); await fits();
  assert.deepEqual(errors, []);
  console.log('Technician levels passed');
} finally { await browser?.close(); server.kill(); }
