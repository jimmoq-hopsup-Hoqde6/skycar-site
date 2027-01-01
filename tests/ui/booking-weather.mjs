// Rain on the customer's booking, the technician's job and list, and while choosing a time. Mocked API and made-up weather only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3214', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3214'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    try { ready = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok; } catch {}
    if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const now = Date.now(), at = hours => new Date(now + hours * 3600000).toISOString();
  const appointment = { starts_at: at(30), ends_at: at(32) };
  const wet = { status: 'ready', rain: 'likely', chance: 70, mm: 4, source: 'met', checked_at: at(-1) };
  const dry = { ...wet, rain: 'unlikely', chance: 5, mm: 0 };
  const later = { status: 'later', from: at(48) };
  const offer = (n, weather) => ({ id: `${n}`.repeat(8) + '-1111-4111-8111-111111111111', expert_id: expert, expert_name: `Repairer ${n}`, expert_description: 'Synthetic', scope_summary: 'Repaint the left door.', total_price_cents: 65000, currency: 'AUD', status: 'issued', expires_at: at(20), ...appointment, ...(weather === undefined ? {} : { weather }) });
  let journey = {}, job = {}, detail = {}, list = {};
  const headers = { 'X-Skycar-Account': account };
  await page.route(/\/api\/v1\/care\/journey\/[^/]+$/, route => route.fulfill({ headers, json: { data: {
    id, kind: 'guest', state: 'scheduled', revision: 1, request: { vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the left door', created_at: at(-20) },
    details: { name: 'Synthetic Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, quotes: [], selected_quote_id: null, appointment,
    events: [{ id: 1, type: 'rain_expected', occurred_at: at(-1) }], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' }, ...journey } } }));
  await page.route(/\/api\/v1\/technician\//, route => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Not in this test.' } } }));
  await page.route(/\/jobs\/[^/]+\/time$/, route => route.fulfill({ headers, json: { data: { open: true, offer: null, minutes: 180, suggestions: [] } } }));
  const profile = { expert_id: expert, business_name: 'Synthetic Panel Care', description: 'Synthetic repairer', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const listed = () => ({ id, kind: 'guest', vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the left door', postcode: '5000', state: 'scheduled', access: 'selected', created_at: at(-20), appointment, contact: null, ...job });
  await page.route(/\/api\/v1\/technician\/jobs$/, route => route.fulfill({ headers, json: { data: { profile, jobs: [listed()], has_more: false, ...list } } }));
  await page.route(/\/api\/v1\/technician\/jobs\/[^/]+$/, route => route.fulfill({ headers, json: { data: { profile, job: { ...listed(), photos: [] }, own_quotes: [], completion_photos: [], estimate: null, photo_checks: [], ...detail } } }));
  const box = page.getByRole('region', { name: 'Weather' });
  const fits = async () => { for (const width of [320, 390, 1280]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `fits ${width}`); } await page.setViewportSize({ width: 390, height: 844 }); };
  const shot = (name, locator = page) => process.env.EVIDENCE_DIR ? locator.screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png` }) : null;

  // Customer: confirmed booking.
  journey = { weather: wet };
  await page.goto(`${origin}/care/journey/${id}`);
  await box.getByRole('heading', { name: 'Rain likely, 70%' }).waitFor();
  assert.match(await box.getByRole('link', { name: 'email Skycar' }).getAttribute('href'), /^mailto:/);
  await box.getByRole('link', { name: 'MET Norway' }).waitFor(); await box.getByRole('link', { name: 'CC BY 4.0' }).waitFor();
  await page.getByText('Rain forecast for the appointment').waitFor();
  await fits(); await box.scrollIntoViewIfNeeded(); await shot('customer');
  for (const [weather, text] of [[dry, 'Rain not expected, 5%'], [{ ...wet, chance: null }, 'Rain likely, about 4 mm'], [{ ...wet, rain: 'possible', chance: null, mm: 0.4 }, 'Rain possible, less than 1 mm'], [later, 'It’s too early for a reliable forecast.'], [{ status: 'unavailable' }, 'We can’t check the forecast right now.'], [{ ...dry, source: 'practice' }, 'Practice weather for testing']]) {
    journey = { weather }; await page.reload(); await box.getByText(text).first().waitFor();
    assert.equal(await box.getByRole('link', { name: 'email Skycar' }).count(), weather.rain === 'likely' ? 1 : 0);
  }
  for (const quiet of [{}, { weather: null }, { weather: { status: 'storm' } }, { weather: wet, payment: { status: 'refunded', amount_cents: 65000, refunded_at: at(-1) } }]) {
    journey = quiet; await page.reload(); await page.getByRole('heading', { name: 'Service details' }).waitFor();
    assert.equal(await box.count(), 0, 'no weather box');
  }

  // Customer: comparing offered times.
  journey = { state: 'quotes_ready', appointment: null, quotes: [offer(1, wet), offer(2, later), offer(3)] };
  await page.reload();
  const card = n => page.getByRole('article', { name: `Quote from Repairer ${n}` });
  await card(1).getByText('Rain likely, 70%').waitFor(); await card(2).getByText(/Rain forecast available from/).waitFor();
  assert.equal(await card(3).locator('.quote-weather').count(), 0);
  await fits(); await shot('quote', card(1));

  // Technician: the job, the list, and choosing a time.
  detail = { weather: wet };
  await page.goto(`${origin}/technician/jobs/${id}`);
  await box.getByText('Check with the customer that the work can be done under cover.').waitFor();
  await fits(); await box.scrollIntoViewIfNeeded(); await shot('technician');
  list = { rain_jobs: [id] };
  await page.goto(`${origin}/technician/jobs`); await page.getByText('Rain likely at this booking').waitFor(); await shot('technician-list', page.getByRole('region', { name: 'Your next job' }));
  list = {}; await page.reload(); await page.getByRole('heading', { name: 'Your next job' }).waitFor();
  assert.equal(await page.getByText('Rain likely at this booking').count(), 0);
  job = { state: 'booking_requested', appointment: null };
  detail = { rain_outlook: { source: 'met', until: '2027-01-08', days: [{ date: '2027-01-05', rain: 'likely', chance: 70 }, { date: '2027-01-06', rain: 'possible', chance: null }] } };
  await page.goto(`${origin}/technician/jobs/${id}`);
  const note = page.getByRole('note', { name: 'Rain forecast' });
  await note.getByText('Likely: Tue 5 Jan (70%)').waitFor(); await note.getByText('Possible: Wed 6 Jan').waitFor();
  await fits(); await shot('technician-time', note);
  detail = { rain_outlook: null }; await page.reload(); await page.getByRole('heading', { name: 'Agree on a day and time' }).waitFor(); assert.equal(await note.count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: rain shows on bookings, jobs and offered times, and nothing shows when there is no forecast');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
