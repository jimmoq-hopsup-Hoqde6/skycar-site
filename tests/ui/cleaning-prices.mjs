// Cleaning price lists (D-027): the technician sets prices; the customer compares, picks a time and pays. Mocked API only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { careJobPrice } from '../../src/domain/care/pricing.mjs';
import { coverageRoute } from './support/coverage-fixture.mjs';
import { mockSettings } from './technician-settings-mock.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3251', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = `guest:${id}`, tech = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3251'], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: 'practice', FEATURE_CARE: 'true', FEATURE_CLEANING_PRICES: 'true' } });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    try { ready = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok; } catch { /* starting */ }
    if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  context.setDefaultTimeout(10000);
  const errors = [];
  const open = async () => { const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); return page; };
  const look = async (page, name, fullPage = false) => {
    for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}`); }
    if (process.env.EVIDENCE_DIR) { await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png`, fullPage }); }
  };

  // ---- Technician ----
  const work = await open();
  let prices = [], failNext = false;
  const headers = { 'X-Skycar-Account': tech };
  await work.route('**/api/v1/technician/cleaning-prices', route => {
    if (route.request().method() === 'PUT') {
      if (failNext) { failNext = false; return route.fulfill({ status: 503, headers, json: { error: { message: 'Please retry.', retryable: true } } }); }
      assert.equal(route.request().headers()['x-skycar-account'], tech);
      prices = route.request().postDataJSON().prices;
    }
    return route.fulfill({ headers, json: { data: { open: true, offers_cleaning: true, prices } } });
  });
  await mockSettings(work, tech);
  await work.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { jobs: [], has_more: false, profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Car Care', description: 'Cleaning', services: ['cleaning'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' } } } }));
  await work.route('**/api/v1/technician/job-types', route => route.fulfill({ headers, json: { data: { services: ['cleaning'], job_types: ['cleaning'] } } }));
  await work.goto(`${origin}/technician/profile`);
  await work.getByRole('heading', { name: 'Set your cleaning prices' }).waitFor();
  await look(work, 'technician-my-work');
  await work.getByRole('link', { name: 'Set my prices' }).click();
  await work.getByRole('heading', { name: 'My prices' }).waitFor();
  const service = work.getByRole('region', { name: 'Inside and out' }), cell = size => service.getByRole('group', { name: new RegExp(`^${size}`) });
  await cell('Small').getByLabel('Your price').fill('80');
  await cell('Small').getByText('Customer pays $101.20').waitFor();
  await cell('Medium').getByLabel('Your price').fill('100');
  await cell('Large').getByLabel('Your price').fill('5');
  await work.getByRole('button', { name: 'Save my prices' }).click();
  await work.getByText('Each one must be between').waitFor();
  assert.deepEqual(prices, []);
  await cell('Large').getByLabel('Your price').fill('129.50');
  await cell('Large').getByLabel('Time needed').selectOption('120');
  failNext = true;
  await work.getByRole('button', { name: 'Save my prices' }).click();
  await work.getByText('Please retry.').waitFor();
  assert.equal(await cell('Small').getByLabel('Your price').inputValue(), '80', 'kept after a failed save');
  await look(work, 'technician-prices', true);
  await work.getByRole('button', { name: 'Save my prices' }).click();
  await work.getByText('Customers can now see and book').waitFor();
  assert.deepEqual(prices, [['small', 8000, 90], ['medium', 10000, 90], ['large', 12950, 120]].map(([size, price_cents, minutes]) => ({ package: 'inside_out', size, price_cents, minutes })));
  await work.goto(`${origin}/technician/profile`);
  await work.getByRole('heading', { name: 'Your cleaning prices' }).waitFor();

  // "Car cleaning" isn't ticked: the page says the prices are hidden, and one tap adds it to the other jobs.
  const unticked = await open();
  let jobs = { services: ['repair', 'cleaning'], job_types: ['paint'] }, refuse = true;
  const hiddenTitle = unticked.getByRole('heading', { name: 'Customers can’t see your prices yet' });
  await unticked.route('**/api/v1/technician/cleaning-prices', route => route.fulfill({ headers, json: { data: { open: true, offers_cleaning: true, prices } } }));
  await unticked.route('**/api/v1/technician/job-types', route => {
    if (route.request().method() === 'PUT') {
      if (refuse) { refuse = false; return route.fulfill({ status: 503, headers, json: { error: { message: 'Please retry.', retryable: true } } }); }
      assert.equal(route.request().headers()['x-skycar-account'], tech);
      jobs = { ...jobs, job_types: route.request().postDataJSON().job_types };
    }
    return route.fulfill({ headers, json: { data: jobs } });
  });
  await unticked.goto(`${origin}/technician/prices`);
  await hiddenTitle.waitFor();
  await look(unticked, 'technician-prices-hidden');
  await unticked.getByRole('button', { name: 'Save my prices' }).click();
  await unticked.getByText('until car cleaning is on').waitFor();
  jobs = { ...jobs, job_types: ['paint', 'wheels'] }; // changed in another tab since: must be kept
  await unticked.getByRole('button', { name: 'Turn on car cleaning' }).click();
  await unticked.getByText('Please retry.').waitFor();
  await unticked.getByRole('button', { name: 'Turn on car cleaning' }).click();
  await unticked.getByText('Customers can see your saved prices').waitFor();
  assert.deepEqual(jobs.job_types, ['paint', 'wheels', 'cleaning']);
  assert.equal(await hiddenTitle.count(), 0);
  // Never confirmed any jobs, and also does repairs: they choose them all in their filters.
  jobs = { ...jobs, job_types: null };
  await unticked.reload();
  await hiddenTitle.waitFor();
  assert.equal(await unticked.getByRole('link', { name: 'Choose the jobs I do' }).getAttribute('href'), '/technician/filters');
  assert.equal(await unticked.getByRole('button', { name: 'Turn on car cleaning' }).count(), 0);
  await unticked.close();

  // ---- Customer: prices before any contact details ----
  const page = await open();
  const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
  const at = hours => new Date(Math.ceil(Date.now() / 1800000) * 1800000 + hours * 3600000).toISOString();
  const total = cents => careJobPrice(cents).total_cents, asked = [];
  await page.route('**/api/v1/care/cleaning-prices?*', route => {
    const size = new URL(route.request().url()).searchParams.get('size'); asked.push(size);
    const offer = (n, pack, price, minutes, rating) => ({ expert_id: `${n}1111111-1111-4111-8111-111111111111`, name: `Synthetic Cleaner ${n}`, package: pack, total_cents: total(price), minutes, next_start: at(5 + n), rating_average: rating, rating_count: rating ? 12 : 0 });
    return route.fulfill({ json: { data: { offers: size === 'small' ? [] : [offer(1, 'exterior', 6000, 45, 4.9), offer(1, 'inside_out', 10000, 90, 4.9), offer(2, 'inside_out', 12000, 120, null), offer(2, 'full_detail', 35000, 300, null)] } } });
  });
  await page.goto(`${origin}/care/cleaning?for=cleaning`);
  await page.getByLabel('Suburb').fill('Adelaide'); await page.getByLabel('Postcode').fill('5000');
  await page.getByRole('button', { name: 'See prices' }).click();
  await page.getByRole('heading', { name: 'Choose your clean' }).waitFor();
  const pack = page.getByRole('region', { name: 'Inside and out' });
  await pack.locator('.clean-price').getByText('$126.50').waitFor(); await pack.getByText('Vacuum: seats').waitFor();
  assert.deepEqual(await page.locator('.menu-package h3').allInnerTexts(), ['Basic interior', 'Exterior clean', 'Inside and out', 'Deep interior clean', 'Exterior detail and polish', 'Full detail', 'Pre-sale detail']);
  assert.equal(await page.getByRole('group', { name: 'How often?' }).count(), 0, 'plans are switched off');
  await look(page, 'customer-menu', true);
  await pack.getByText('2 technicians near you').click();
  await pack.getByText('New on Skycar').waitFor();
  await page.getByRole('radio', { name: /Small/ }).check();
  await page.getByRole('button', { name: 'Ask for a quote: Inside and out' }).waitFor();
  // No price for this one: it becomes a normal request for a quote.
  const asks = await open(); await asks.route(coverage.pattern, coverage.handler);
  await asks.route('**/api/v1/care/cleaning-prices?*', route => route.fulfill({ json: { data: { offers: [] } } }));
  await asks.goto(`${origin}/care/cleaning?for=detailing`);
  await asks.getByLabel('Suburb').fill('Adelaide'); await asks.getByLabel('Postcode').fill('5000'); await asks.getByRole('button', { name: 'See prices' }).click();
  await asks.getByRole('button', { name: 'Ask for a quote: Full detail' }).click();
  await asks.getByText('Your choice: Full detail, medium car.').waitFor();
  assert.ok(await asks.getByRole('group', { name: 'When do you need it?' }).isVisible());
  await asks.close();
  await page.getByRole('radio', { name: /Medium/ }).check();
  await page.getByLabel('Anything we should know?').fill('Dog hair on the back seat');
  await page.getByRole('button', { name: 'Choose Inside and out' }).click();

  // ---- Contact details, with the choice carried along ----
  let sent;
  await page.route('**/api/v1/care/guest-requests', route => { sent = route.request().postDataJSON(); return route.fulfill({ status: 201, json: { data: { id, stage: 'request_received', created_at: new Date().toISOString() } } }); });
  await page.getByText('Your choice: Inside and out, medium car.').waitFor();
  assert.equal(await page.getByRole('group', { name: 'When do you need it?' }).isVisible(), false, 'the real time comes next');
  await page.getByLabel('Your car').fill('Synthetic Mazda CX-5');
  await look(page, 'customer-check', true);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Name').fill('Synthetic Customer'); await page.getByLabel('Email').fill('synthetic@example.com'); await page.getByLabel('Phone').fill('0400000000');
  await page.getByRole('checkbox').last().check();
  await page.getByRole('button', { name: 'See my times' }).click();
  await page.getByRole('heading', { name: 'Now choose your time.' }).waitFor();
  assert.deepEqual([sent.cleaning, sent.description, sent.postcode], [{ package: 'inside_out', size: 'medium' }, 'Inside and out. Dog hair on the back seat', '5000']);

  // ---- The booking page: compare, pick a time, booked at once ----
  const quote = (n, price, minutes) => ({ id: `${n}0000000-0000-4000-8000-000000000000`, expert_id: `${n}1111111-1111-4111-8111-111111111111`, expert_name: `Synthetic Cleaner ${n}`, expert_description: 'Synthetic', from_price_list: true,
    scope_summary: 'Inside and out, medium car. Hand wash and dry. Wheels, tyres and arches.', total_price_cents: total(price), currency: 'AUD', status: 'issued', expires_at: at(4), starts_at: at(5 + n), ends_at: new Date(Date.parse(at(5 + n)) + minutes * 60000).toISOString() });
  let journey = { state: 'quotes_ready', quotes: [quote(1, 10000, 90), quote(2, 12000, 120)], cleaning: { choice: { package: 'inside_out', size: 'medium' }, booked: false, held_until: null } };
  const hour = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', hour: 'numeric', hourCycle: 'h23' });
  const times = Array.from({ length: 120 }, (_, n) => at(6 + n / 2)).filter(time => { const h = Number(hour.format(new Date(time))); return h >= 8 && h < 16; });
  const booked = []; let chosen, lose = true;
  await page.route(`**/api/v1/care/journey/${id}`, route => route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { id, kind: 'guest', revision: 1, request: { vehicle: 'Synthetic Mazda CX-5', service: 'cleaning', description: 'Inside and out.', created_at: at(-1) },
    details: { name: 'Synthetic Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' }, ...journey } } }));
  await page.route(`**/api/v1/care/journey/${id}/cleaning*`, route => {
    if (route.request().method() === 'GET') return route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { times } } });
    const body = route.request().postDataJSON();
    if (body.action === 'choose') { chosen = body; return route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { saved: true } } }); }
    booked.push([route.request().headers()['idempotency-key'], body]);
    if (lose) { lose = false; return route.abort(); }
    journey = { ...journey, state: 'scheduled', selected_quote_id: journey.quotes[0].id, quotes: [{ ...journey.quotes[0], status: 'selected' }], appointment: { starts_at: body.starts_at, ends_at: new Date(Date.parse(body.starts_at) + 5400000).toISOString() }, cleaning: { ...journey.cleaning, booked: true, held_until: new Date(Date.now() + 3500000).toISOString() }, events: [{ id: 1, type: 'prices_ready', occurred_at: at(0) }] };
    return route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { id, state: 'scheduled', revision: 2, replayed: false } } });
  });
  await page.getByRole('link', { name: /Choose my time/ }).click();
  await page.getByRole('heading', { name: 'Inside and out' }).first().waitFor();
  await page.getByText('Change service or car size').click();
  await page.getByLabel('Car size').selectOption('large'); await page.getByRole('button', { name: 'Update prices' }).click();
  await assertSoon(() => chosen?.size === 'large');
  await look(page, 'customer-compare', true);
  await page.getByRole('article', { name: 'Quote from Synthetic Cleaner 1' }).getByRole('button', { name: /^Book / }).click();
  const booking = page.locator('.cleaning-book');
  await booking.getByRole('group', { name: 'Day' }).getByRole('button').nth(1).click();
  await booking.locator('.cleaning-times button').nth(2).click();
  await booking.getByLabel('Service street address').fill('1 Synthetic Street');
  await look(page, 'customer-times');
  await booking.getByRole('button', { name: /^Book / }).click();
  await booking.getByRole('button', { name: 'Check my booking' }).click();
  await page.getByRole('heading', { name: 'Pay to keep your time' }).waitFor();
  assert.equal(booked.length, 2); assert.deepEqual(booked[0], booked[1], 'a lost answer is asked again with the same key');
  await page.getByText('WE’RE HOLDING YOUR TIME').waitFor(); await page.getByText('Held until you pay').waitFor();
  await page.getByRole('button', { name: 'Pay $126.50 securely' }).waitFor();
  await page.evaluate(() => scrollTo(0, 0));
  await look(page, 'customer-pay', true);

  assert.deepEqual(errors, []);
  console.log('PASS: a technician sets cleaning prices; a customer compares packages, books a free time and is asked to pay.');
} finally { await browser?.close(); server.kill('SIGTERM'); }

async function assertSoon(check) { for (let i = 0; i < 50 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 100)); assert.ok(check()); }
