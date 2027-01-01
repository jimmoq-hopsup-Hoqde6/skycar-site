// Technician and customer screens for the drive to a booking, over one mocked trip. Real rules run in PostgreSQL.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3217', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', later = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', guest = `guest:${id}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3217'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(origin)).ok) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  // 8:40 am in Adelaide, for a 9:30 am booking.
  const now = Date.parse('2026-12-28T22:10:00Z'), iso = minutes => new Date(now + minutes * 60000).toISOString();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const maps = [];
  await context.route('https://www.google.com/**', route => { maps.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: '<h1>Maps</h1>' }); });
  const tech = await context.newPage(), customer = await context.newPage(), errors = [];
  for (const page of [tech, customer]) { page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); await page.clock.install({ time: now }); }

  let trip = null, paid = false, state = 'scheduled', dropReply = false, other = null;
  const commands = [];
  const appointment = { starts_at: iso(50), ends_at: iso(170) };
  const profile = { expert_id: account, business_name: 'Coastline Paint Repair', description: 'Mobile scratch and dent repairs.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const job = { id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Scratch on the left rear door', postcode: '5067', state, access: 'selected', created_at: iso(-3000), appointment, contact: null };
  await tech.route(/\/api\/v1\/technician\//, async route => {
    const request = route.request(), path = new URL(request.url()).pathname, headers = { 'X-Skycar-Account': account };
    if (path.endsWith('/trip')) {
      if (request.method() === 'GET') return route.fulfill({ json: { data: { state, trip, paid, other } }, headers });
      const command = request.postDataJSON(), key = request.headers()['idempotency-key'], repeat = commands.some(item => item.key === key);
      commands.push({ key, command });
      if (!repeat) {
        const eta = command.payload.eta_minutes, expected_at = eta ? iso(eta) : null;
        trip = command.action === 'set_off' ? { status: 'driving', set_off_at: iso(0), expected_at, arrived_at: null }
          : command.action === 'arrive' ? { set_off_at: iso(18), ...trip, status: 'arrived', expected_at: null, arrived_at: iso(18) }
            : { ...trip, status: command.action === 'pause' ? 'paused' : 'driving', expected_at };
      }
      if (dropReply) { dropReply = false; return route.abort('failed'); }
      return route.fulfill({ json: { data: { status: trip.status } }, headers });
    }
    if (path.endsWith('/jobs')) return route.fulfill({ json: { data: { profile, has_more: false, marks: Object.fromEntries([id, later].map(key => [key, { rush: null, paid: true, trip: key === id && trip ? trip.status : 'none', time_from: null, answer: null, fix: null, fix_at: null }])), jobs: [{ ...job, id: later, vehicle: 'Mazda CX-5 2022', appointment: { starts_at: iso(50 + 2880), ends_at: iso(170 + 2880) } }, job] } }, headers });
    if (path.endsWith(id)) return route.fulfill({ json: { data: { profile, own_quotes: [], completion_photos: [], job: { ...job, photos: [], contact: { name: 'Sam Example', phone: '0400 000 000', address: '14 Example Street', suburb: 'Norwood', postcode: '5067' } } } }, headers });
    return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test', retryable: false } } });
  });
  await customer.route(/\/api\/v1\/care\/journey\//, route => {
    const headers = { 'X-Skycar-Account': guest };
    if (route.request().url().endsWith('/trip')) return route.fulfill({ json: { data: { state, trip } }, headers });
    return route.fulfill({ headers, json: { data: { id, kind: 'guest', state, revision: 1, request: { vehicle: job.vehicle, service: 'repair', description: job.description, created_at: job.created_at }, details: { name: 'Sam Example', phone: '0400000000', suburb: 'Norwood', postcode: '5067', address: '14 Example Street' },
      quotes: [{ id: quoteId, expert_name: profile.business_name, expert_description: profile.description, scope_summary: 'Repair and repaint the left rear door', total_price_cents: 82225, currency: 'AUD', status: 'selected', expires_at: iso(-600), ...appointment }],
      selected_quote_id: quoteId, appointment, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'held', amount_cents: 82225, held_at: iso(-1000) } } } });
  });
  await mkdir('.garage-qa', { recursive: true });
  const shoot = (page, name) => page.screenshot({ path: `.garage-qa/${name}.png` });
  const panel = tech.getByRole('region', { name: /^(Your next job|On your way\?)$/ });
  const seen = customer.getByRole('status', { name: 'Your technician’s trip' });

  // The schedule lists confirmed work by day, soonest first, and opens the booking.
  await tech.goto(`${origin}/technician/jobs`);
  const schedule = tech.getByRole('region', { name: 'Booked jobs' });
  await schedule.getByRole('heading', { name: 'Today' }).waitFor();
  assert.match(await schedule.innerText(), /Today[\s\S]*9:30[\s\S]*Corolla[\s\S]*Thursday 31 December[\s\S]*CX-5/);
  assert.equal(await schedule.getByText('Leaving now? Open it and tap “I’m on my way”').count(), 1, 'only the first job today');
  await schedule.scrollIntoViewIfNeeded(); await shoot(tech, 'technician-schedule');
  await schedule.getByRole('link', { name: /Corolla/ }).click();

  // Nobody is sent off to a job that isn't paid.
  await panel.getByText('The customer hasn’t paid yet, so don’t set off.', { exact: false }).waitFor();
  assert.equal(await panel.getByRole('link', { name: 'I’m on my way' }).count(), 0);
  paid = true;
  await tech.getByRole('button', { name: 'Refresh jobs' }).click();
  await panel.getByRole('link', { name: 'I’m on my way' }).waitFor();
  // Photos and starting wait for that tap, and each of them leads to it.
  const pick = tech.getByLabel('Add before photos');
  assert.equal(await pick.count(), 0);
  assert.equal(await tech.getByRole('link', { name: '“I’m on my way” or “I’m already here”' }).count(), 2);
  assert.equal(await panel.getByText('takes its place', { exact: false }).count(), 0);
  assert.match(await tech.getByRole('link', { name: 'Directions to 14 Example Street, Norwood' }).getAttribute('href'), /destination=14\+Example\+Street%2C\+Norwood\+5067/);

  await customer.goto(`${origin}/care/journey/${id}`);
  await customer.getByRole('heading', { name: 'Your appointment is confirmed' }).waitFor();
  assert.equal(await seen.count(), 0);

  // One tap opens Google Maps and tells the customer. A lost reply is retried with the same key.
  await panel.getByLabel('How long is the drive?', { exact: false }).selectOption('20');
  await panel.scrollIntoViewIfNeeded(); await shoot(tech, 'technician-on-my-way');
  dropReply = true;
  const popup = context.waitForEvent('page');
  await panel.getByRole('link', { name: 'I’m on my way' }).click();
  await (await popup).close();
  assert.equal(maps.length, 1);
  assert.equal(new URL(maps[0]).searchParams.get('destination'), '14 Example Street, Norwood 5067, Australia');
  await panel.getByRole('button', { name: 'Try again' }).click();
  await panel.getByRole('button', { name: 'Pause' }).and(tech.locator(':enabled')).waitFor();
  assert.deepEqual(commands[0], commands[1]);
  assert.deepEqual(commands[0].command, { action: 'set_off', payload: { eta_minutes: 20 } });
  await pick.waitFor({ state: 'attached' });
  await panel.scrollIntoViewIfNeeded(); await shoot(tech, 'technician-driving');

  // The customer's open page finds out by itself.
  await customer.bringToFront(); await customer.clock.runFor(31000);
  await seen.getByText('Coastline Paint Repair is on the way').waitFor();
  assert.match(await seen.innerText(), /Expected around 9:00/);
  await seen.scrollIntoViewIfNeeded(); await shoot(customer, 'customer-on-the-way');

  await tech.bringToFront(); await panel.getByRole('button', { name: 'Pause' }).click();
  await panel.getByText('Paused.', { exact: false }).waitFor(); await shoot(tech, 'technician-paused');
  await customer.bringToFront(); await customer.clock.runFor(31000);
  await seen.getByText('Trip updates are paused').waitFor();
  assert.doesNotMatch(await seen.innerText(), /Expected around/);
  await shoot(customer, 'customer-paused');

  await tech.bringToFront();
  const again = context.waitForEvent('page');
  await panel.getByRole('link', { name: 'Carry on driving' }).click(); await (await again).close();
  await panel.getByRole('button', { name: 'I’ve arrived' }).and(tech.locator(':enabled')).click();
  await panel.getByText('You’ve arrived, and the customer can see it.').waitFor();
  await panel.getByRole('link', { name: 'Next: take your before photos' }).click();
  assert.equal(await tech.getByRole('heading', { name: 'Your before photos' }).evaluate(node => node.getBoundingClientRect().top < innerHeight), true);
  await shoot(tech, 'technician-before-photos-open');
  assert.deepEqual(commands.slice(2).map(item => item.command.action), ['pause', 'resume', 'arrive']);
  await customer.bringToFront(); await customer.clock.runFor(31000);
  await seen.getByText('Coastline Paint Repair has arrived').waitFor(); await shoot(customer, 'customer-arrived');

  // Another job is the next one, and this technician forgot to tap: one button, no "on the way", nobody stuck.
  trip = null; other = { id: later, starts_at: iso(20) };
  await tech.bringToFront(); await tech.reload();
  await panel.getByText('this one takes its place', { exact: false }).waitFor();
  assert.match(await panel.innerText(), /your 9:00\sam job is your next job/);
  await panel.scrollIntoViewIfNeeded(); await shoot(tech, 'technician-forgot');
  other = null;
  await panel.getByRole('button', { name: 'I’m already here' }).click();
  await panel.getByText('You’ve arrived, and the customer can see it.').waitFor(); await pick.waitFor({ state: 'attached' });
  assert.deepEqual(commands.at(-1).command, { action: 'arrive', payload: {} });
  assert.equal(maps.length, 2, 'already there, so no Maps');
  await tech.goto(`${origin}/technician/jobs`); await tech.getByRole('region', { name: 'Needs you' }).getByRole('link', { name: /Corolla.*Your next job: you’ve arrived/ }).waitFor(); await shoot(tech, 'technician-next-job');
  // Even once the booked time is over.
  trip = null; await tech.clock.setFixedTime(now + 180 * 60000); await tech.goto(`${origin}/technician/jobs/${id}`);
  await panel.getByText('This booking’s time has passed.', { exact: false }).waitFor();
  assert.equal(await panel.getByRole('link', { name: 'I’m on my way' }).count(), 0); assert.equal(await panel.getByRole('button', { name: 'I’m already here' }).isEnabled(), true);

  // Once work starts the trip is over and the page moves on.
  state = 'in_progress'; trip = null;
  await customer.clock.runFor(31000);
  await customer.getByRole('heading', { name: 'Your technician is at work' }).waitFor();
  assert.equal(await seen.count(), 0);

  for (const page of [tech, customer]) for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no sideways scrolling at ${width}`);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: schedule → unpaid block → one tap opens Maps and the photos and tells the customer → exact retry → pause hides the time → carry on → arrived → forgot to tap → work started (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
