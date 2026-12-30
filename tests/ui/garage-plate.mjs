// Adding a Garage car by its number plate. The Garage and the lookup are answered in the browser, so PlateAPI is never called.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const shots = process.env.EVIDENCE, accountId = 'aaaaaaaa-0000-4000-8000-000000000001', servers = [];
const start = async (port, extra) => {
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: '', ...extra } });
  servers.push(server); const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) return origin; } catch { /* starting */ } await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('test server must start');
};
let browser;
try {
  const [on, off] = await Promise.all([start(3251, { VEHICLE_LOOKUP: 'on', PLATEAPI_KEY: 'test-key', QUOTING_SERVICE_URL: 'http://127.0.0.1:9' }), start(3252, {})]);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [], hilux = { make: 'Toyota', model: 'Hilux', year_from: 2015, year_to: 2020 }, plate = { text: 'TEST123', state: 'SA' };
  const row = (id, car) => ({ id: `00000000-0000-4000-8000-00000000000${id}`, variant: null, year: null, registration: null, registration_state: null, year_to: null, body_style: null, colour: null, revision: 1, archived_at: null, created_at: '2026-12-30T00:00:00Z', updated_at: '2026-12-30T00:00:00Z', ...car });
  const open = async (origin, cars) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...(shots ? { deviceScaleFactor: 2 } : {}) });
    page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message));
    const garage = { cars, added: [], asked: [], reply: null, failNext: false, photos: [], photoReplies: [] };
    await page.route('**/api/v1/vehicles/identify', route => { garage.asked.push(route.request().postDataJSON()); return route.fulfill(garage.reply); });
    await page.route('**/api/v1/vehicles/identify?only=looks', async route => { await page.evaluate(() => window.dispatchEvent(new Event('focus'))); return route.fulfill({ json: { data: { status: 'unreadable', plate: null, cars: [], style: 'ute', colour: 'white' } } }); });
    await page.route('**/api/v1/garage/**', route => {
      const request = route.request(), url = request.url();
      if (url.includes('/invoices')) return route.fulfill({ json: { data: { on: false, invoices: [] } }, headers: { 'X-Skycar-Account': accountId } });
      if (request.method() === 'POST' && url.endsWith('/photo')) {
        garage.photos.push({ url, key: request.headers()['idempotency-key'], type: request.headers()['content-type'], bytes: request.postDataBuffer() });
        const status = garage.photoReplies.shift() ?? 201; if (status === 201) garage.photo = request.postDataBuffer();
        return route.fulfill({ status, json: status === 201 ? { data: {} } : { error: { code: 'TEMPORARILY_UNAVAILABLE', message: 'Later.', retryable: true } } });
      }
      if (garage.photo && url.endsWith('/photo')) return route.fulfill({ body: garage.photo, contentType: 'image/jpeg', headers: { 'X-Skycar-Account': accountId } });
      if (/\/(photo|picture)/.test(url)) return route.fulfill({ status: 204, headers: { 'X-Skycar-Account': accountId } });
      if (request.method() === 'GET') return route.fulfill({ json: { data: { items: garage.cars, nextCursor: null }, meta: { accountId } } });
      garage.added.push({ key: request.headers()['idempotency-key'], car: request.postDataJSON() });
      if (garage.failNext) { garage.failNext = false; return route.fulfill({ status: 503, json: { error: { code: 'TEMPORARILY_UNAVAILABLE', message: 'Later.', retryable: true } } }); }
      const saved = row(9, request.postDataJSON()); garage.cars = [...garage.cars, saved];
      return route.fulfill({ status: 201, json: { data: saved, meta: { accountId } } });
    });
    await page.goto(`${origin}/garage`); return { page, garage };
  };
  const answer = data => ({ json: { data: { plate, cars: [], style: null, colour: null, ...data } } });
  const button = (page, name) => page.getByRole('button', { name, exact: true }), heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor();
  const shot = async (page, name) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: `${shots}/garage-plate-${name}.png`, fullPage: true }); } };
  const fits = async page => { for (const width of [320, 390, 768, 1280]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}`); } await page.setViewportSize({ width: 390, height: 844 }); };

  // An empty Garage asks for the plate straight away.
  const { page, garage } = await open(on, []);
  await heading(page, 'Add your first car'); await fits(page); await shot(page, '1-first');
  await button(page, 'Find my car').click(); await page.getByText('Enter your number plate, using letters and numbers only.').waitFor(); assert.equal(garage.asked.length, 0);
  garage.reply = answer({ status: 'not_found' });
  await page.getByLabel('Number plate', { exact: true }).fill('test 123'); await button(page, 'Find my car').click();
  await page.getByText('We found no car for TEST123 in SA.', { exact: false }).waitFor(); await shot(page, '2-not-found');
  assert.equal(await page.getByLabel('Number plate', { exact: true }).inputValue(), 'test 123', 'the plate can be corrected');
  garage.reply = answer({ status: 'lookup_unavailable', wait: true }); await button(page, 'Find my car').click(); await page.getByText('Please wait a minute and try again, or type the details instead.').waitFor();
  garage.reply = answer({ status: 'found', cars: [hilux], style: 'ute' });
  await button(page, 'Find my car').click(); await heading(page, 'Is this your car?');
  await page.getByText('2015–2020 Toyota Hilux').waitFor(); assert.deepEqual(garage.asked.at(-1), { plate: 'TEST123', state: 'SA' });
  assert.equal(await page.getByRole('img', { name: /^Drawing of/ }).count(), 0, 'no car before its colour is known'); await button(page, 'Yes, add my car').click(); await page.getByText('Choose the cab first.').waitFor(); await page.getByLabel(/^Cab/).selectOption('Double cab'); await button(page, 'Yes, add my car').click(); await page.getByText('Choose the colour first.').waitFor(); assert.equal(garage.added.length, 0);
  const held = []; await page.route('**/*-paint.webp', route => held.push(route)); 
  // The colour comes from a photo, also when the phone's camera makes the page load its cars again.
  const camera = page.waitForEvent('filechooser'); await button(page, 'Get the colour from a photo').click(); const taken = await camera; await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await taken.setFiles('public/images/quote-car-front.webp');
  await page.getByText('Colour taken from your photo.', { exact: false }).waitFor(); assert.equal(await page.getByLabel(/^Colour/).inputValue(), 'white');
  await page.waitForTimeout(700); assert.ok(held.length); assert.equal(await page.locator('.garage-drawn-car image').count(), 0, 'no car in another colour while the paint is on its way');
  await page.unroute('**/*-paint.webp'); for (const route of held) await route.continue(); await page.locator('.garage-drawn-car [data-ready] image').nth(1).waitFor({ state: 'attached' });
  await page.getByRole('img', { name: 'Drawing of a white Ute' }).waitFor(); await fits(page); await shot(page, '3-found');

  // Looking at another app and coming back keeps the car, without a second lookup. An unclear save repeats the same car.
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.getByRole('status').filter({ hasText: 'Loading' }).waitFor({ state: 'detached' });
  await heading(page, 'Is this your car?'); assert.equal(garage.asked.length, 3);
  garage.failNext = true; await button(page, 'Yes, add my car').click(); await button(page, 'Retry same save').click();
  await page.getByText('Toyota Hilux saved to your Garage.').waitFor(); await page.getByRole('link', { name: 'Open Toyota Hilux' }).waitFor(); await shot(page, '4-saved');
  assert.equal(garage.added.length, 2); assert.deepEqual(garage.added[0], garage.added[1]);
  assert.deepEqual(garage.added[0].car, { make: 'Toyota', model: 'Hilux', variant: 'Double cab', year: 2015, year_to: 2020, registration: 'TEST123', registration_state: 'SA', body_style: 'ute', colour: 'white' });

  // The customer's own photo replaces the drawing. The page checks the account again while the camera is open, and an unclear answer is retried safely.
  garage.photoReplies = [503]; const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: 'Add your own photo of the Toyota Hilux' }).click(); const picker = await chooser;
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await picker.setFiles('public/images/quote-car-front.webp');
  await page.getByText('Your photo isn’t saved yet.', { exact: false }).waitFor(); await button(page, 'Try again').click(); await page.getByText('Your photo of the Toyota Hilux is saved. Only you can see it.').waitFor();
  await page.getByRole('img', { name: 'Saved vehicle photo' }).waitFor(); assert.equal(await page.locator('.garage-scene').count(), 0, 'their own photo stays as it is'); assert.equal(await page.getByRole('button', { name: /^Add your own photo/ }).count(), 0); await fits(page); await shot(page, '4b-own-photo');
  assert.equal(garage.photos.length, 2); assert.equal(garage.photos[0].key, garage.photos[1].key); assert.ok(garage.photos[0].bytes.equals(garage.photos[1].bytes)); assert.equal(garage.photos[0].type, 'image/jpeg'); assert.ok(garage.photos[0].bytes.length < 900_000);

  // Another car: the same plate is recognised without a lookup, and Cancel goes back to the list.
  await button(page, 'Add a vehicle').click(); await heading(page, 'Add a car');
  await page.getByLabel('Number plate', { exact: true }).fill('TEST123'); await button(page, 'Find my car').click();
  await page.getByText('Your Toyota Hilux with this plate is already in your Garage.').waitFor(); assert.equal(garage.asked.length, 3);
  await button(page, 'Cancel').click(); await page.getByRole('link', { name: 'Open Toyota Hilux' }).waitFor();

  // Several matches, then a change by hand. The range stays while the year does.
  const several = await open(on, []); several.garage.reply = answer({ status: 'found', cars: [hilux, { ...hilux, model: 'Fortuner' }], style: null });
  await several.page.getByLabel('Number plate', { exact: true }).fill('TEST123'); await button(several.page, 'Find my car').click(); await heading(several.page, 'Which one is yours?'); await shot(several.page, '5-several');
  await button(several.page, '2015–2020 Toyota Fortuner').click(); await button(several.page, 'Change the details').click();
  assert.equal(await several.page.getByLabel(/^Registration/).inputValue(), 'TEST123');
  await several.page.getByLabel(/^Type of car/).selectOption('suv'); await several.page.getByLabel(/^Colour/).selectOption('grey'); await several.page.getByLabel(/^Variant/).fill('GX'); await button(several.page, 'Save vehicle').click(); await several.page.getByText('Toyota Fortuner saved to your Garage.').waitFor();
  assert.deepEqual([several.garage.added[0].car.variant, several.garage.added[0].car.year, several.garage.added[0].car.year_to], ['GX', 2015, 2020]);

  // A type the lookup doesn't know is asked for. Something Skycar has no picture of is saved as not known.
  const odd = await open(on, []); odd.garage.reply = answer({ status: 'found', cars: [{ ...hilux, model: 'Supra' }], style: null });
  await odd.page.getByLabel('Number plate', { exact: true }).fill('TEST123'); await button(odd.page, 'Find my car').click(); await heading(odd.page, 'Is this your car?');
  await odd.page.getByLabel(/^Colour/).selectOption('red'); await button(odd.page, 'Yes, add my car').click(); await odd.page.getByText('Choose the type of car first.').waitFor();
  await odd.page.getByLabel(/^Type of car/).selectOption('other'); await button(odd.page, 'Yes, add my car').click(); await odd.page.getByText('Toyota Supra saved to your Garage.').waitFor();
  assert.deepEqual([odd.garage.added[0].car.body_style, odd.garage.added[0].car.colour], [null, 'red']); await odd.page.close();

  // Lookups that fail or reach a limit open the form with the plate already in it.
  for (const reply of [answer({ status: 'lookup_unavailable' }), { status: 429, json: { error: { code: 'DAILY_LIMIT_REACHED', message: 'Limit.', retryable: false } } }, { status: 500, body: 'no' }]) {
    const trouble = await open(on, []); trouble.garage.reply = reply;
    await trouble.page.getByLabel(/^State/).selectOption('VIC'); await trouble.page.getByLabel('Number plate', { exact: true }).fill('TEST123'); await button(trouble.page, 'Find my car').click();
    await trouble.page.getByText('Add your car’s details below.', { exact: false }).waitFor(); if (reply.json?.data) { await fits(trouble.page); await shot(trouble.page, '6-by-hand'); }
    assert.equal(await trouble.page.getByLabel(/^Registration/).inputValue(), 'TEST123'); assert.equal(await trouble.page.getByLabel(/^State or territory/).inputValue(), 'VIC');
    await trouble.page.getByLabel('Make', { exact: true }).fill('Mazda'); await trouble.page.getByLabel('Model', { exact: true }).fill('3'); await trouble.page.getByLabel(/^Type of car/).selectOption('hatch'); await trouble.page.getByLabel(/^Colour/).selectOption('red'); await button(trouble.page, 'Save vehicle').click();
    await trouble.page.getByText('Mazda 3 saved to your Garage.').waitFor(); assert.equal(trouble.garage.added[0].car.registration_state, 'VIC'); await trouble.page.close();
  }
  // By hand a ute is asked for its cab as well, and another type of car is not.
  const ute = await open(off, []); await button(ute.page, 'Add your first vehicle').click(); await ute.page.getByLabel('Make', { exact: true }).fill('Ford'); await ute.page.getByLabel('Model', { exact: true }).fill('Ranger');
  await ute.page.getByLabel(/^Type of car/).selectOption('suv'); assert.equal(await ute.page.getByLabel(/^Cab/).count(), 0); await ute.page.getByLabel(/^Type of car/).selectOption('ute');
  await ute.page.getByLabel(/^Variant/).fill('XLT'); await ute.page.getByLabel(/^Cab/).selectOption('Single cab'); await ute.page.getByLabel(/^Colour/).selectOption('blue'); await fits(ute.page); await shot(ute.page, '6c-cab');
  await button(ute.page, 'Save vehicle').click(); await ute.page.getByText('Ford Ranger saved to your Garage.').waitFor(); assert.equal(ute.garage.added[0].car.variant, 'XLT Single cab'); await ute.page.close();
  // Typing the details is always there, and Cancel returns to the plate.
  const hand = await open(on, []); await button(hand.page, 'Type the details instead').click(); await heading(hand.page, 'Make room for your car');
  await button(hand.page, 'Cancel').click(); await heading(hand.page, 'Add your first car'); assert.equal(hand.garage.asked.length, 0);

  // After a real front scan the photo can become the Garage picture, only when the customer asks for it.
  const scan = await open(on, []); await scan.page.unroute('**/api/v1/vehicles/identify'); await scan.page.route('**/api/v1/vehicles/identify', route => route.fulfill(answer({ status: 'found', cars: [hilux], style: 'ute', colour: 'white' })));
  await scan.page.goto(`${on}/care/quote`); await scan.page.locator('.car-photo-actions .cam-library input').setInputFiles('public/images/quote-car-front.webp');
  await button(scan.page, 'Add to your Garage for quick checkout').click(); await button(scan.page, 'Use this photo in your Garage').waitFor(); assert.equal(scan.garage.photos.length, 0); await fits(scan.page); await shot(scan.page, '7-keep-photo');
  scan.garage.photoReplies = [503]; await button(scan.page, 'Use this photo in your Garage').click(); await scan.page.getByText('We couldn’t save your photo just now.', { exact: false }).waitFor();
  await button(scan.page, 'Use this photo in your Garage').click(); await scan.page.getByText('Your photo is in your Garage.').waitFor();
  assert.equal(scan.garage.photos.length, 2); assert.equal(scan.garage.photos[0].key, scan.garage.photos[1].key); assert.match(scan.garage.photos[0].url, /vehicles\/00000000-0000-4000-8000-000000000009\/photo$/);
  await button(scan.page, 'Yes, choose the damage').waitFor();

  // With the lookup off nothing changes.
  const plain = await open(off, []); await button(plain.page, 'Add your first vehicle').click(); await heading(plain.page, 'Make room for your car'); assert.equal(await plain.page.getByText('PlateAPI').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: a Garage car is added from its number plate, and by hand whenever the plate can’t help');
} finally { await browser?.close(); for (const server of servers) server.kill('SIGTERM'); }
