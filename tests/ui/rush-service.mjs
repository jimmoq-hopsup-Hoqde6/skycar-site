// When do you need it? (D-047): the 24-hour service or a window with a day, free times with the technician's price, and one tap to book (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { mockSettings } from './technician-settings-mock.mjs';
import { createServer } from 'node:http';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3271, origin = `http://127.0.0.1:${PORT}`, shots = process.env.RUSH_SHOTS || '.garage-qa', uuid = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const id = uuid(1), calm = uuid(2), quoteId = uuid(9), expert = uuid('c'), account = uuid('b'), guest = `guest:${id}`;
// Only the price of the 24-hour service comes from the database here.
const stub = createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(req.url.includes('care_rush_settings') ? '{"technician_cents":8000,"hours":24}' : '[]'); });
stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore',
  env: { ...process.env, SKYCAR_ENV: 'demo', RUSH_SERVICE: 'on', NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${stub.address().port}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: `sb_secret_${'x'.repeat(24)}` } });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready, 'server started');
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const now = Date.parse('2027-01-12T00:00:00Z'), at = (day, hour) => new Date(Date.parse(`2027-01-${day}T00:00:00+10:30`) + hour * 3600000).toISOString(); // now: Tue 10:30 am in Adelaide
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Australia/Perth' });
  await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  const errors = [], open = async () => { const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); await page.clock.install({ time: now }); return page; };
  const fits = async page => { for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scrolling at ${width}`); } };
  const shot = async (part, name) => part.screenshot({ path: `${shots}/${name}.png` });

  // ---- The customer says when they need it ----
  const form = await open(), coverage = coverageRoute(); await form.route(coverage.pattern, coverage.handler);
  const bodies = []; let refuse = true;
  await form.route('**/api/v1/care/guest-requests', route => { bodies.push(route.request().postDataJSON());
    if (refuse) { refuse = false; return route.fulfill({ status: 409, json: { error: { code: 'RUSH_CHANGED', message: 'The 24-hour service has changed.', retryable: false } } }); }
    return route.fulfill({ status: 201, json: { data: { id, stage: 'request_received', created_at: new Date(now).toISOString() } } }); });
  await form.goto(`${origin}/care/request`);
  const when = form.getByRole('group', { name: 'When do you need it?' });
  // Not for cleaning, and nobody gets it by accident.
  await when.getByRole('radio', { name: /^Within 24 hours, \+\$88/ }).waitFor(); assert.ok(await when.getByRole('radio', { name: 'I’m flexible' }).isChecked());
  await form.getByRole('radio', { name: /^Cleaning/ }).check(); assert.equal(await when.getByRole('radio', { name: /24 hours/ }).count(), 0);
  await form.getByRole('radio', { name: /^Repair/ }).check();
  await form.getByLabel('Your car').fill('Mazda 3 2021'); await form.getByLabel('What would you like done?').fill('Scratch along the front bumper');
  await when.getByRole('radio', { name: 'In the next 7 days' }).check();
  const best = when.getByLabel('A day that suits you best (optional)');
  assert.deepEqual([await best.getAttribute('min'), await best.getAttribute('max')], ['2027-01-12', '2027-01-19']);
  await best.fill('2027-01-15'); await fits(form); await shot(when, '1-when-week');
  await when.getByRole('radio', { name: /^Within 24 hours/ }).check(); assert.equal(await best.count(), 0);
  await when.getByText('If the work doesn’t start in time, you don’t pay it.', { exact: false }).waitFor(); await fits(form); await shot(when, '2-when-24-hours');
  await form.getByRole('button', { name: 'Continue', exact: true }).click();
  await form.getByLabel('Suburb').fill('Adelaide'); await form.getByLabel('Postcode').fill('5000'); await form.getByRole('button', { name: 'Continue', exact: true }).click();
  await form.getByText('24-hour service, $88 extra').waitFor();
  await form.getByLabel('Name').fill('Sam Example'); await form.getByLabel('Email').fill('sam@example.com'); await form.getByLabel('Phone').fill('0400000000'); await form.getByRole('checkbox').last().check();
  const submit = form.locator('form.guest-form button[type=submit]'); await submit.click();
  await form.getByText('The 24-hour service has changed.').waitFor();
  assert.deepEqual(bodies[0].needed, { window: 'rush', extra_cents: 8800 }); assert.equal(bodies[0].preferred_window, 'flexible'); assert.ok(!('when' in bodies[0]));
  // Switched off meanwhile: everything stays, and another time goes through.
  await form.getByRole('button', { name: 'Edit car and details' }).click(); await when.getByRole('radio', { name: 'In the next 14 days' }).check(); await best.fill('2027-01-20');
  await form.getByRole('button', { name: 'Continue', exact: true }).click(); await form.getByRole('button', { name: 'Continue', exact: true }).click();
  await form.getByText('In the next 14 days, best on Wed 20 Jan').waitFor(); await submit.click();
  await form.getByRole('heading', { name: 'Your request is in.' }).waitFor();
  assert.deepEqual(bodies[1].needed, { window: 'fortnight', day: '2027-01-20' }); assert.equal(bodies[1].preferred_window, 'seven_to_fourteen_days');
  await form.close();

  // ---- The technician approves the price, and free times go with it ----
  const tech = await open(), commands = []; let sent = null;
  const line = { label: 'Front bumper', low_cents: 45000, high_cents: 55000, note: null }, estimate = { status: 'estimated', source: 'service', low_cents: 45000, high_cents: 55000, lines: [line] };
  const span = (day, hour) => ({ starts_at: at(day, hour), ends_at: at(day, hour + 3) });
  const deadline = at(13, 9.5), plans = { [id]: { last_day: '2027-01-13', day: null, deadline, extra_cents: 8000, minutes: 180, times: [span(12, 14), span(13, 8)], offered: [] },
    [calm]: { last_day: '2027-01-19', day: '2027-01-15', deadline: null, extra_cents: 0, minutes: 180, times: [span(14, 8), span(16, 8), span(18, 8)], offered: [] } };
  const profile = { expert_id: expert, business_name: 'Coastline Paint Repair', description: 'Mobile paint repairs.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const job = (which, n) => ({ id: which, kind: 'guest', vehicle: n ? 'Toyota Corolla 2020' : 'Mazda 3 2021', service: 'repair', description: n ? 'Dent in the left guard' : 'Scratch along the front bumper', postcode: '5000', state: 'review', access: 'invited', created_at: new Date(now - 3600000 + n).toISOString(), appointment: null, contact: null });
  const jobs = [job(id, 0), job(calm, 1)];
  await tech.route(/\/api\/v1\/technician\//, route => {
    const request = route.request(), path = new URL(request.url()).pathname, headers = { 'X-Skycar-Account': account }, found = jobs.find(item => path.endsWith(item.id));
    if (path === '/api/v1/technician/jobs') return route.fulfill({ headers, json: { data: { profile, jobs, has_more: false, top: { top: false, jobs: 4, ratings: 3, average: 4.9, need_jobs: 50, need_ratings: 5, need_average: 4.8 },
      requests: jobs.map(item => ({ id: item.id, estimate, scope: 'Repair: Front bumper.', quote: sent?.[item.id] ?? null, plan: plans[item.id] })) } } });
    if (!found) return route.fulfill({ status: 404, json: { error: { message: 'Not part of this test', retryable: false } } });
    if (request.method() === 'POST') { const body = request.postDataJSON(); commands.push(body); sent = { ...sent, [found.id]: { price_cents: body.payload.total_price_cents, expires_at: at(19, 9) } }; plans[found.id].offered = body.payload.times ?? [];
      return route.fulfill({ headers, json: { data: { id: found.id, action: 'quote', state: 'quotes_ready', quote_id: quoteId, replayed: false } } }); }
    return route.fulfill({ headers, json: { data: { profile, job: { ...found, photos: [] }, own_quotes: sent?.[found.id] ? [{ id: quoteId, scope_summary: 'The agreed work', technician_price_cents: sent[found.id].price_cents, total_price_cents: 90000, currency: 'AUD', status: 'issued', expires_at: at(19, 9), starts_at: null, ends_at: null }] : [], estimate, plan: plans[found.id] } } });
  });
  await tech.goto(`${origin}/technician/jobs`);
  const fast = tech.locator('main'), slow = fast;
  await tech.getByRole('link', { name: /Mazda 3 2021.*24-hour job.*Start by Wed 13 Jan/ }).click();
  await fast.getByText('24-hour job, $80 extra for you').waitFor(); await fast.getByText('Start by Wed 13 Jan, 9:30 am.', { exact: false }).waitFor();
  await fast.getByRole('button', { name: 'Approve $500' }).waitFor(); await fast.getByText('Tue 12 Jan, 2 pm', { exact: true }).waitFor(); await fits(tech); await shot(fast, '3-technician-24-hours');
  // Approving stays one tap. The times Skycar found go along.
  await fast.getByRole('button', { name: 'Approve $500' }).click(); await tech.getByText('$500 sent for the Mazda 3 2021 with 2 free times.', { exact: false }).waitFor();
  assert.deepEqual(commands[0].payload, { scope_summary: 'Repair: Front bumper.', total_price_cents: 50000, times: plans[id].times });
  await fast.getByText('You offered Tue 12 Jan, 2:00 pm to 5:00 pm', { exact: false }).waitFor();
  // Or the technician changes them: one out, another one in.
  await tech.getByRole('link', { name: 'Next request: Toyota Corolla 2020' }).click();
  await slow.getByText('Best on Fri 15 Jan').waitFor(); await slow.getByRole('button', { name: 'Change your free times' }).click(); await slow.getByText('You have no free time on Fri 15 Jan, so these are the closest.').waitFor();
  await slow.getByText('To offer a different time, untick one first.').waitFor();
  await slow.getByRole('checkbox', { name: /^Mon 18 Jan/ }).uncheck(); await slow.getByRole('button', { name: 'Add another time' }).click();
  assert.equal(await slow.getByLabel('Day').inputValue(), '2027-01-15'); await slow.getByLabel('Start').selectOption('13:00'); await slow.getByRole('button', { name: 'Add this time' }).click();
  await slow.getByRole('checkbox', { name: 'Fri 15 Jan, 1:00 pm to 4:00 pm' }).waitFor(); await fits(tech); await shot(slow, '4-technician-times');
  await slow.getByRole('button', { name: 'Approve $500' }).click(); await tech.getByText('with 3 free times', { exact: false }).waitFor();
  assert.deepEqual(commands[1].payload.times.map(item => item.starts_at), [at(14, 8), at(15, 13), at(16, 8)]);
  // What it takes to see them first is on their profile.
  await mockSettings(tech, account); await tech.goto(`${origin}/technician/profile`); await tech.getByText('You have 4 jobs and 3 ratings, with an average of 4.9.').waitFor();
  await tech.close();

  // ---- The customer taps a time, and that books it ----
  const customer = await open(), chosen = []; let state = 'quotes_ready', taken = false, rush = { active: true, reason: null, deadline, extra_cents: 8800, refund: null }, booked = null;
  const offered = [span(12, 14), span(13, 8), span(14, 8)];
  await customer.route(/\/api\/v1\/care\/journey\//, route => {
    const request = route.request(), path = new URL(request.url()).pathname, headers = { 'X-Skycar-Account': guest };
    if (path.endsWith('/rush')) { rush = { ...rush, active: false, reason: 'customer' }; return route.fulfill({ headers, json: { data: { stopped: true } } }); }
    if (!path.endsWith(id)) return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test', retryable: false } } });
    if (request.method() === 'POST') { const { payload } = request.postDataJSON(); chosen.push(payload);
      if (!taken) { taken = true; return route.fulfill({ status: 409, json: { error: { code: 'SLOT_UNAVAILABLE', message: 'The technician already has work at that time. Choose another time.', retryable: false } } }); }
      booked = offered.find(item => item.starts_at === payload.starts_at) ?? null; state = booked ? 'scheduled' : 'booking_requested'; return route.fulfill({ headers, json: { data: { id, state, replayed: false } } }); }
    return route.fulfill({ headers, json: { data: { id, kind: 'guest', state, revision: 1, request: { vehicle: 'Mazda 3 2021', service: 'repair', description: 'Scratch along the front bumper', created_at: new Date(now - 3600000).toISOString() },
      details: { name: 'Sam Example', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, needed: { window: 'rush', last_day: '2027-01-13', day: null, rush },
      quotes: [{ id: quoteId, expert_id: expert, expert_name: 'Coastline Paint Repair', expert_description: 'Mobile paint repairs.', scope_summary: 'Repair: Front bumper.', total_price_cents: 63250 + (rush.active ? 8800 : 0), ...(rush.active ? { extra_cents: 8800 } : {}), top: true, currency: 'AUD', status: state === 'quotes_ready' ? 'issued' : 'selected', expires_at: at(19, 9), starts_at: null, ends_at: null, times: state === 'quotes_ready' ? offered.slice(taken ? 1 : 0) : [] }],
      selected_quote_id: state === 'quotes_ready' ? null : quoteId, appointment: booked, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' } } } });
  });
  await customer.goto(`${origin}/care/journey/${id}`);
  const quote = customer.getByRole('article', { name: 'Quote from Coastline Paint Repair' });
  await quote.getByText('Top technician').waitFor(); await quote.getByText('All fees included, with $88 for the 24-hour service').waitFor(); await customer.getByText('The work starts by Wed 13 Jan, 9:30 am', { exact: false }).waitFor();
  await quote.getByRole('button', { name: 'Thu 14 Jan, 8:00 am to 11:00 am After the 24 hours, so $88 less' }).waitFor();
  await fits(customer); await shot(quote, '5-customer-price-and-times');
  await quote.getByRole('button', { name: 'Tue 12 Jan, 2:00 pm to 5:00 pm' }).click();
  const choice = customer.locator('#book'); await choice.getByText('Tue 12 Jan, 2:00 pm to 5:00 pm').waitFor(); await choice.getByLabel('Service street address').fill('1 Test Street'); await fits(customer); await shot(choice, '6-customer-books');
  // Another customer was faster: nothing is booked, and the times that are left can be tapped.
  await choice.getByRole('button', { name: 'Book this time' }).click(); await customer.getByText('Choose another time.', { exact: false }).first().waitFor();
  await quote.getByRole('button', { name: 'Tue 12 Jan, 2:00 pm to 5:00 pm' }).waitFor({ state: 'detached' });
  await quote.getByRole('button', { name: /^Wed 13 Jan, 8:00 am/ }).click(); assert.equal(await choice.getByLabel('Service street address').inputValue(), '1 Test Street');
  await choice.getByRole('button', { name: 'Book this time' }).click(); await customer.getByRole('heading', { name: 'Last step: pay to secure your booking' }).waitFor();
  assert.deepEqual(chosen, [offered[0], offered[1]].map(item => ({ quote_id: quoteId, address: '1 Test Street', starts_at: item.starts_at })));
  await fits(customer); await customer.evaluate(() => scrollTo(0, 0)); await shot(customer, '7-customer-booked');
  assert.equal(await customer.getByRole('button', { name: 'No longer urgent? Take it off' }).count(), 0, 'agreed, so it stays');
  // Too late: the page says the money comes back.
  rush = { ...rush, active: false, reason: 'too_late', refund: 'due' }; await customer.reload(); await customer.getByRole('heading', { name: 'Your $88 is coming back to you' }).waitFor();
  // None of the times suit: choose the technician and agree on one together. And the extra can be taken off.
  state = 'quotes_ready'; rush = { active: true, reason: null, deadline, extra_cents: 8800, refund: null }; await customer.reload();
  await customer.getByRole('button', { name: 'No longer urgent? Take it off' }).click(); await customer.getByRole('button', { name: 'Yes, take it off' }).click();
  await quote.getByText('$632.50 total').waitFor(); assert.equal(await customer.getByText('24-hour service').count(), 0);
  await quote.getByRole('button', { name: 'None of these suit me' }).click(); await choice.getByLabel('Service street address').fill('1 Test Street'); await choice.getByRole('button', { name: 'Continue to day and time' }).click();
  await customer.getByRole('heading', { name: 'You’ve chosen Coastline Paint Repair' }).waitFor(); assert.deepEqual(chosen[2], { quote_id: quoteId, address: '1 Test Street' });
  assert.deepEqual(errors, []);
  console.log('PASS: 24 hours or a window with a day → price with free times → one tap books it → taken times, late refunds and taking the extra off (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); stub.close(); }
