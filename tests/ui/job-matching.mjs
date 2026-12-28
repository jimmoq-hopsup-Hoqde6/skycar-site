// Technicians confirm which jobs they can do and how far they travel; customers see preferred technicians first (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3217, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [];
  const open = async () => { const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); return page; };
  const fits = async page => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };

  // ---- Technician ----
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account };
  const tech = await open();
  let types = null, failNext = false, locationSaves = [];
  // One postcode every 2 km.
  let travel = { base_postcode: null, travel_km: null, postcodes: 60, in_reach: 60, distances: Array.from({ length: 60 }, (_, n) => n * 2), sharing: false, located_at: null };
  const saves = [];
  await tech.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { has_more: false, distances: { 'dddddddd-dddd-4ddd-8ddd-dddddddddddd': 11.6 },
    jobs: [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', kind: 'guest', vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the rear bumper', postcode: '5159', state: 'review', access: 'invited', created_at: '2026-12-26T00:00:00Z', appointment: null, contact: null }],
    profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Panel Care', description: 'Repairs', services: ['repair'], postcodes: ['5000', '5006', '5007', '5008', '5009', '5159'], insurance_valid_until: '2030-12-31' } } } }));
  await tech.route('**/api/v1/technician/job-types', route => {
    if (route.request().method() === 'PUT') {
      if (failNext) { failNext = false; return route.fulfill({ status: 503, headers, json: { error: { message: 'Please retry.', retryable: true } } }); }
      assert.equal(route.request().headers()['x-skycar-account'], account);
      types = route.request().postDataJSON().job_types; saves.push(types);
    }
    return route.fulfill({ headers, json: { data: { services: ['repair'], job_types: types } } });
  });
  await tech.route('**/api/v1/technician/travel', route => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      if (body.base_postcode === '9999') return route.fulfill({ status: 400, headers, json: { error: { message: 'Enter a postcode in Adelaide.', retryable: false } } });
      if ('location' in body) { locationSaves.push(body.location); travel = { ...travel, sharing: !!body.location, located_at: body.location && new Date().toISOString() }; }
      else travel = { ...travel, ...body, in_reach: travel.distances.filter(km => km <= body.travel_km).length };
    }
    return route.fulfill({ headers, json: { data: travel } });
  });
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('heading', { name: 'Set your job filters' }).waitFor();
  await tech.getByText('Service postcode 5159 · About 12 km away').waitFor();
  // A long postcode list stays folded away, and the job uses the technician's own wording.
  assert.equal(await tech.getByText('5000, 5006, 5007').isVisible(), false);
  await tech.getByText('You cover 6 postcodes').click();
  await tech.getByText('5000, 5006, 5007').waitFor();
  await tech.getByText('Waiting for your price').waitFor();
  await tech.getByRole('link', { name: 'Set my filters' }).click();
  await tech.getByRole('heading', { name: 'Confirm the jobs you can do' }).waitFor();
  const pdr = tech.getByRole('checkbox', { name: /Paintless dent repair/ });
  assert.ok(await pdr.isChecked(), 'everything starts ticked');
  assert.equal(await tech.getByRole('checkbox', { name: /cleaning/i }).count(), 0, 'only services staff approved');
  await fits(tech);
  await pdr.uncheck();
  await tech.screenshot({ path: `${shots}/technician-job-types.png` });
  failNext = true;
  await tech.getByRole('button', { name: 'Confirm my jobs' }).click();
  await tech.getByText('Please retry.').waitFor();
  assert.ok(!await pdr.isChecked(), 'the choice is kept after a failed save');
  await tech.getByRole('button', { name: 'Confirm my jobs' }).click();
  await tech.getByRole('heading', { name: 'Jobs you can do' }).waitFor();
  assert.deepEqual(saves, [['paint', 'wheels', 'other']]);
  await tech.getByText('Scratch and paint repair · Wheel rim repair · Anything that isn’t a car').waitFor();
  await tech.getByText('Change', { exact: true }).click();
  await tech.getByRole('checkbox', { name: /Scratch and paint/ }).uncheck();
  await tech.getByRole('checkbox', { name: /Wheel rim/ }).uncheck();
  await tech.getByRole('checkbox', { name: /isn’t a car/ }).uncheck();
  await tech.getByRole('button', { name: 'Save changes' }).click();
  await tech.getByText('Choose at least one kind of job you can do.').waitFor();
  assert.equal(saves.length, 1);

  // How far they travel.
  const panel = tech.locator('section', { has: tech.locator('#radius-title') });
  const slider = tech.getByRole('slider', { name: /Furthest you’ll go/ });
  assert.equal(await slider.inputValue(), '25', 'a sensible suggestion');
  await panel.getByText('Covers 13 of your 60 service postcodes.').waitFor();
  await slider.fill('40');
  await panel.getByText('Covers 21 of your 60 service postcodes.').waitFor();
  await panel.getByLabel('Your usual postcode').fill('9999');
  await panel.getByRole('button', { name: 'Save distance' }).click();
  await tech.getByText('Enter a postcode in Adelaide.').waitFor();
  assert.deepEqual([await slider.inputValue(), await panel.getByLabel('Your usual postcode').inputValue()], ['40', '9999'], 'kept after a refused save');
  await panel.getByLabel('Your usual postcode').fill('5000');
  await panel.getByRole('button', { name: 'Save distance' }).click();
  await tech.getByText('Saved. New jobs follow your filters from now on.').waitFor();
  assert.deepEqual([travel.base_postcode, travel.travel_km], ['5000', 40]);

  // Their location: refused first, then allowed, renewed when it is old, and switched off.
  await panel.getByRole('button', { name: 'Use my location' }).click();
  await tech.getByText(/Skycar isn’t allowed to use your location/).waitFor();
  assert.deepEqual(locationSaves, []);
  await context.grantPermissions(['geolocation'], { origin });
  await context.setGeolocation({ latitude: -34.9285, longitude: 138.6007 });
  await slider.fill('30');
  await panel.getByRole('button', { name: 'Use my location' }).click();
  await panel.getByText('Measured from your location').waitFor();
  assert.deepEqual(locationSaves, [{ lat: -34.9285, lng: 138.6007 }]);
  assert.equal(await slider.inputValue(), '30', 'an unsaved radius is kept');
  await panel.getByRole('button', { name: 'Save distance' }).click();
  await tech.getByText('Saved. New jobs follow your filters from now on.').waitFor();
  await fits(tech);
  await tech.locator('.technician-shell').screenshot({ path: `${shots}/technician-filters.png` });
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByText('Up to 30 km from your location').waitFor();
  assert.equal(locationSaves.length, 1, 'still fresh');
  travel = { ...travel, located_at: null };
  await tech.reload();
  await tech.getByText('Up to 30 km from your location').waitFor();
  assert.equal(locationSaves.length, 2, 'renewed on the next visit');
  await tech.locator('section', { has: tech.locator('#filters-title') }).screenshot({ path: `${shots}/technician-filter-summary.png` });
  await fits(tech);
  await tech.getByRole('link', { name: 'Change filters' }).click();
  await panel.getByRole('button', { name: 'Stop using my location' }).click();
  await tech.getByText('Location is off and deleted.').waitFor();
  assert.equal(locationSaves.at(-1), null);
  await panel.getByText('Measured from your postcode').waitFor();

  // ---- Customer ----
  const id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const later = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const quote = (n, member) => ({ id: `${n}0000000-0000-4000-8000-000000000000`, expert_id: `${n}1111111-1111-4111-8111-111111111111`, expert_name: `Repairer ${n}`,
    expert_description: 'Synthetic repairer', scope_summary: 'Repaint the rear bumper scratch.', total_price_cents: 40000 + n * 1000, currency: 'AUD', status: 'issued',
    expires_at: later(24), starts_at: '2027-01-08T00:00:00Z', ends_at: '2027-01-08T04:00:00Z', member,
    technician: { rating_average: 4.8, rating_count: 12, jobs_completed: 31, next_available: '2027-01-08' }, ...(n === 4 ? {} : { distance_km: n * 4 }) });
  let quotes = [quote(1, false), quote(2, true), quote(3, true), quote(4, false), quote(5, true), quote(6, true)];
  const customer = await open();
  await customer.route(`**/api/v1/care/journey/${id}`, route => route.fulfill({ headers: { 'X-Skycar-Account': `guest:${id}` }, json: { data: { id, kind: 'guest', state: 'quotes_ready', revision: 1,
    request: { vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the rear bumper', created_at: later(-2) }, details: { name: 'Synthetic', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' },
    quotes, selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: null } } } }));
  await customer.goto(`${origin}/care/journey/${id}`);
  const preferred = customer.getByRole('region', { name: 'Preferred technicians' });
  await preferred.waitFor();
  const names = scope => scope.getByRole('article').evaluateAll(cards => cards.map(card => card.getAttribute('aria-label').at(-1)).join(''));
  assert.equal(await names(preferred), '235', 'three members, lowest price first');
  assert.equal(await names(customer), '235', 'the rest wait behind the button');
  await preferred.getByRole('article', { name: 'Quote from Repairer 2' }).getByText('About 8 km away').waitFor();
  await preferred.getByRole('article').first().screenshot({ path: `${shots}/quote-distance.png` });
  await customer.locator('.journey-section').first().screenshot({ path: `${shots}/preferred-technicians.png` });
  await customer.getByText('Further technicians (3)').click();
  assert.equal(await names(customer), '235146', 'every quote is there');
  await fits(customer);
  await customer.getByRole('article', { name: 'Quote from Repairer 1' }).getByRole('button', { name: 'Choose a time →' }).click();
  await customer.getByRole('heading', { name: /^Repairer 1 · / }).waitFor();
  quotes = [quote(1, false), quote(2, false)];
  await customer.reload();
  await customer.getByRole('article').first().waitFor();
  assert.equal(await names(customer), '12');
  assert.equal(await customer.getByText(/Preferred technicians|Further technicians/).count(), 0, 'one plain list without members');

  assert.deepEqual(errors, []);
  console.log('PASS: technicians confirm their jobs and distance; three preferred technicians, then every other quote.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
