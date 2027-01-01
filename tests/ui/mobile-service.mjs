// "We come to you" and what is needed on site, on every screen that shows it. Mocked API only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3237', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3237'], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: 'practice' } });
// Without the car scan, customers still book with the forms where they type everything themselves.
const byHand = 'http://127.0.0.1:3238';
const typed = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3238'], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: '' } });
let browser;
try {
  for (const address of [origin, byHand]) {
    let ready = false;
    for (let i = 0; i < 150 && !ready; i++) {
      try { ready = (await fetch(address, { signal: AbortSignal.timeout(1000) })).ok; } catch {}
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'test server must start');
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const box = page.getByRole('region', { name: 'Where we work' });
  const check = async (name, water, title = 'We come to you') => {
    if (title) await box.getByRole('heading', { name: title }).waitFor(); else { await box.getByText('Please make sure there is:').waitFor(); assert.equal(await box.getByRole('heading').count(), 0); }
    await box.getByText('off-street spot').waitFor(); await box.getByText('within 20 metres').waitFor();
    assert.equal(await box.getByText('water tap').count(), water ? 1 : 0, `${name}: water`);
    for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}`); }
    if (process.env.EVIDENCE_DIR) { await box.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' })); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png` }); }
  };
  const coverage = coverageRoute();
  await page.route(coverage.pattern, coverage.handler);

  // Before a service is chosen, the water tap is listed as cleaning and detailing only.
  // Start past the opening door, which has its own test.
  await page.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  await page.goto(origin); await check('home', true);
  await box.getByText('for cleaning and detailing only').waitFor();
  await page.goto(`${origin}/care/start`); await check('start', true);

  // The request form follows the chosen service.
  for (const [service, water] of [['repair', false], ['cleaning', true]]) {
    await page.goto(`${byHand}/care/request?service=${service}`);
    await page.getByLabel('Your car').fill('Synthetic Mazda 3');
    await page.getByLabel('What would you like done?').fill('Synthetic work for this test');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: 'Where is your car?' }).waitFor();
    await check(`form-${service}`, water);
  }

  // Signed in, using a Garage car.
  await page.route('**/api/v1/garage/vehicles?*', route => route.fulfill({ json: { data: { items: [{ id, make: 'Mazda', model: '3', variant: null, year: 2020, registration: 'TEST12', registration_state: 'SA', revision: 1, archived_at: null, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z' }], nextCursor: null } } }));
  await page.goto(`${byHand}/care/request/garage`); await check('garage-repair', false);
  await page.getByText('Detail or clean my car').click(); await check('garage-cleaning', true);

  // On the booking: when giving the address, then as a reminder once confirmed.
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString(), appointment = { starts_at: at(30), ends_at: at(32) };
  let journey = {};
  await page.route(/\/api\/v1\/care\/journey\/[^/]+$/, route => route.fulfill({ headers: { 'X-Skycar-Account': 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }, json: { data: {
    id, kind: 'guest', state: 'scheduled', revision: 1, request: { vehicle: 'Synthetic Mazda 3', service: 'cleaning', description: 'Full clean', created_at: at(-20) },
    details: { name: 'Synthetic Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, quotes: [], selected_quote_id: null, appointment,
    events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' }, ...journey } } }));
  await page.goto(`${origin}/care/journey/${id}`); await check('booked', true, 'Before your technician arrives');
  journey = { state: 'quotes_ready', appointment: null, request: { vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the left door', created_at: at(-20) },
    quotes: [{ id: '11111111-1111-4111-8111-111111111111', expert_id: expert, expert_name: 'Repairer 1', expert_description: 'Synthetic', scope_summary: 'Repaint the left door.', total_price_cents: 65000, currency: 'AUD', status: 'issued', expires_at: at(20), ...appointment }] };
  await page.reload(); await page.getByRole('button', { name: /^Book / }).waitFor(); assert.equal(await box.count(), 0);
  await page.getByRole('button', { name: /^Book / }).click(); await check('address', false, '');
  for (const quiet of [{ state: 'completed', completion_review: { state: 'awaiting_review' } }, { payment: { status: 'refunded', amount_cents: 65000, refunded_at: at(-1) } }]) {
    journey = quiet; await page.reload(); await page.getByRole('heading', { name: 'Your request' }).waitFor();
    assert.equal(await box.count(), 0, 'no reminder once the job is over');
  }
  assert.deepEqual(errors, []);
  console.log('PASS: customers see that Skycar comes to them and what is needed there, with water only for cleaning');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); typed.kill('SIGTERM'); }
