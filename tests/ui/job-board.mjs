// The technician's job inbox sorts jobs by what comes next, with a gold frame for 24-hour jobs and a green tick for paid ones (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { mockSettings } from './technician-settings-mock.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3263', uuid = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const shots = process.env.SKYCAR_SHOTS || '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3263'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const now = Date.parse('2027-01-11T22:30:00Z'), at = hours => new Date(now + hours * 3_600_000).toISOString(); // Tuesday 9 am in Adelaide
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Australia/Perth' });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); await page.clock.install({ time: now });

  const profile = { expert_id: uuid('c'), business_name: 'Coastline Paint Repair', description: 'Mobile paint repairs.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const job = (n, vehicle, description, state, start = null, access = 'selected') => ({ id: uuid(n), kind: 'guest', vehicle, service: 'repair', description, postcode: '5000', state, access, created_at: at(-20 + n / 10), appointment: start === null ? null : { starts_at: at(start), ends_at: at(start + 3) }, contact: null });
  const mark = extra => ({ rush: null, paid: null, trip: null, time_from: null, answer: null, fix: null, fix_at: null, ...extra });
  const jobs = [
    job(1, 'Mazda 3 2021', 'Scratch along the front bumper', 'review', null, 'invited'), job(2, 'Kia Cerato 2022', 'Scraped rear bumper, needed before a trip', 'review', null, 'invited'),
    job(3, 'Toyota Corolla 2020', 'Dent in the left front guard', 'booking_requested'), job(4, 'Hyundai i30 2019', 'Deep scratch over two doors', 'scheduled', 2),
    job(5, 'Ford Ranger 2022', 'Tailgate scraped on a post', 'scheduled', 5), job(6, 'Mazda CX-5 2021', 'Scratch on the right rear door', 'scheduled', 26),
    job(7, 'Subaru Outback 2018', 'Rear bumper repaint', 'completed', -20), job(8, 'Honda Jazz 2017', 'Scuffed front bumper', 'completed', -90),
    job(9, 'VW Golf 2019', 'Scratched left guard', 'completed', -600),
  ];
  const line = { label: 'Bumper', low_cents: 42000, high_cents: 55000, note: null }, estimate = { status: 'estimated', source: 'service', low_cents: 42000, high_cents: 55000, lines: [line] };
  const plan = deadline => ({ last_day: null, day: null, deadline, extra_cents: deadline ? 8000 : 0, minutes: 180, times: [], offered: [] });
  const request = (n, deadline) => ({ id: uuid(n), estimate, scope: 'Repair: Bumper.', quote: null, plan: plan(deadline) });
  let inbox = { profile, jobs, has_more: false, requests: [request(1, null), request(2, at(20))], distances: { [uuid(4)]: 12, [uuid(5)]: 6 }, new_messages: [uuid(3)], rain_jobs: [uuid(6)],
    marks: { [uuid(3)]: mark({ time_from: 'customer' }), [uuid(4)]: mark({ paid: true, trip: 'none', rush: at(6) }), [uuid(5)]: mark({ paid: true, trip: 'none' }), [uuid(6)]: mark({ paid: false }), [uuid(7)]: mark({ answer: 'waiting' }), [uuid(8)]: mark({ answer: 'finished' }) } };
  const paid = (n, kind, place, start, pay_cents, paid) => ({ id: uuid(n), kind, vehicle: jobs[n - 1].vehicle, place, starts_at: at(start), pay_cents, paid });
  const pay = { gst: false, ready: true, reserve_percent: null, jobs: [paid(6, 'booked', 'Burnside', 26, 65000, 'waiting'), paid(5, 'booked', 'Glenelg', 5, 60000, 'held'), paid(4, 'booked', 'Norwood', 2, 95000, 'held'), paid(7, 'done', null, -20, 48000, 'sent'), paid(8, 'done', null, -90, 39000, 'sent')] };
  let payDown = false; const trips = [];
  await page.route(/\/api\/v1\/technician\//, route => {
    const headers = { 'X-Skycar-Account': uuid('b') }, path = new URL(route.request().url()).pathname, found = jobs.find(item => path.endsWith(`/jobs/${item.id}`));
    if (path === '/api/v1/technician/jobs') return route.fulfill({ headers, json: { data: inbox } });
    if (path === '/api/v1/technician/pay') return payDown ? route.fulfill({ status: 503, json: { error: { message: 'down', retryable: true } } }) : route.fulfill({ headers, json: { data: pay } });
    if (path === '/api/v1/technician/payouts') return route.fulfill({ headers, json: { data: { state: 'ready', gst_registered: false } } });
    if (path.endsWith('/trip')) {
      if (route.request().method() === 'POST') { trips.push(route.request().postDataJSON().action); inbox.marks[uuid(4)].trip = 'driving'; return route.fulfill({ headers, json: { data: { status: 'driving' } } }); }
      return route.fulfill({ headers, json: { data: { state: 'scheduled', paid: true, other: null, trip: trips.length ? { status: 'driving', set_off_at: at(0), expected_at: null, arrived_at: null } : null } } });
    }
    if (found) return route.fulfill({ headers, json: { data: { profile, job: { ...found, photos: [], contact: found.state === 'scheduled' ? { name: 'Sam Example', address: '14 Example Street', suburb: 'Norwood', postcode: '5067' } : null }, own_quotes: [], ...(found.access === 'invited' ? { estimate } : {}) } } });
    return route.fulfill({ status: 404, json: { error: { message: 'Not part of this test', retryable: false } } });
  });
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
  const section = name => page.getByRole('region', { name });
  const border = locator => locator.evaluate(node => getComputedStyle(node).borderTopColor);

  await page.goto(`${origin}/technician/jobs`);
  await page.getByRole('heading', { name: 'Needs your answer 3' }).waitFor(); await page.getByRole('heading', { name: 'Good morning' }).waitFor();
  // Every job is in one place only, in the order the technician needs them.
  assert.deepEqual((await page.locator('.technician-shell h2').allInnerTexts()).map(text => text.replace('\n', ' ')), ['Your next job', 'Needs your answer 3', 'Later today', 'Wed 13 Jan', 'Waiting for the customer']);
  for (const { vehicle } of jobs.filter(job => !/Jazz|Golf/.test(job.vehicle))) assert.equal(await page.getByText(vehicle, { exact: true }).count(), 1, vehicle);
  assert.equal(await page.getByText(/Jazz|Golf/).count(), 0, 'finished jobs are on the profile');
  // This week's pay, the same as in the calendar. What isn't paid yet says so, and last month's job doesn't count.
  assert.match(await page.getByRole('link', { name: /This week/ }).innerText(), /\$2,680[\s\S]*4 jobs[\s\S]*\$650 of this isn’t paid yet/);

  // A 24-hour job comes first, in gold, although the other customer asked earlier.
  const gold = 'rgb(220, 182, 92)', answers = section(/^Needs your answer/), links = answers.getByRole('link'), next = section('Your next job'), booked = section('Booked jobs');
  assert.match(await links.first().innerText(), /Kia Cerato[\s\S]*24-hour job[\s\S]*\$485/); assert.equal(await border(links.first()), gold); assert.notEqual(await border(links.last()), gold);
  await answers.getByRole('link', { name: /Corolla.*The customer suggested a time.*New message/ }).waitFor();

  // The next job has its time, pay and address, and leaves with one tap. Without a tap the page stays where it is.
  await next.getByText('14 Example Street, Norwood', { exact: false }).waitFor();
  assert.match(await next.innerText(), /11:00 am[\s\S]*\$950[\s\S]*i30[\s\S]*Confirmed and paid[\s\S]*24-hour job, start by/); assert.equal(await border(next.locator('.next-job')), gold);
  assert.match(await next.getByRole('link', { name: 'I’m on my way' }).getAttribute('href'), /^https:\/\/www\.google\.com\/maps\/dir/);
  assert.match(await booked.innerText(), /Later today[\s\S]*2 pm[\s\S]*Ranger[\s\S]*Glenelg[\s\S]*\$600[\s\S]*Wed 13 Jan[\s\S]*CX-5[\s\S]*Not paid yet[\s\S]*Rain likely/);
  assert.equal(await page.locator('main').getByText('✓').count(), 2); // Never for the unpaid one.
  await fits(); await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/job-board.png`, fullPage: true });
  await next.getByRole('link', { name: 'I’m on my way' }).click(); await page.waitForURL(`**/technician/jobs/${uuid(4)}`); assert.deepEqual(trips, ['set_off']);
  await page.getByText('The customer can see you’re on the way', { exact: false }).waitFor();

  // The Pay page: only money the customer has paid counts, and every job is there with its amount.
  await page.getByRole('link', { name: 'Pay', exact: true }).click(); await page.getByRole('heading', { name: 'Your pay' }).waitFor();
  await section('On its way to you').getByText('$1,550').waitFor(); await fits();
  assert.match(await section('Coming up').innerText(), /i30[\s\S]*\$950[\s\S]*Ranger[\s\S]*\$600[\s\S]*CX-5[\s\S]*Not paid by the customer yet[\s\S]*\$650/);
  assert.match(await section('Sent to you').innerText(), /Outback[\s\S]*\$480[\s\S]*Jazz[\s\S]*\$390/);
  await page.getByText('Bank account and GST').click(); await page.getByRole('button', { name: 'Change my bank details' }).waitFor();
  await page.screenshot({ path: `${shots}/pay.png`, fullPage: true });
  // The amounts can be missing: the page says so, and tries again on a tap. The jobs work without them.
  payDown = true; await page.reload(); await page.getByText('couldn’t be loaded just now', { exact: false }).waitFor();
  await page.goto(`${origin}/technician/jobs`); await next.waitFor(); assert.equal(await page.getByText('$950').count(), 0); payDown = false;

  // Finished work is kept in the profile by month, with only the newest month open. 
  await mockSettings(page, uuid('b')); await page.goto(`${origin}/technician/profile#finished`);
  const mine = section('Your finished jobs'), older = mine.getByRole('link', { name: /VW Golf/ });
  await mine.getByRole('link', { name: /Honda Jazz.*Finished/ }).waitFor(); assert.match(await mine.innerText(), /January 2027\s*1 job[\s\S]*December 2026\s*1 job/);
  assert.equal(await older.isVisible(), false); await mine.getByText('December 2026').click(); await older.waitFor();
  await mine.screenshot({ path: `${shots}/job-board-profile.png` });
  for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 900 }); await fits(); }
  inbox.marks[uuid(4)].trip = 'none'; await page.goto(`${origin}/technician/jobs`); await booked.waitFor(); await page.screenshot({ path: `${shots}/job-board-wide.png`, fullPage: true });
  await page.getByRole('link', { name: /Ford Ranger/ }).click(); await page.waitForURL(`**/technician/jobs/${uuid(5)}`);

  // When the payments can't be read, nothing is called paid.
  inbox = { ...inbox, marks: undefined }; await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`${origin}/technician/jobs`);
  await next.getByText('Booked', { exact: true }).waitFor(); assert.equal(await page.getByText('Confirmed and paid').count(), 0);
  // A page from before an update can't read the new answer: it opens itself again, once (docs/APP_VERSION.md).
  let asked = 0; inbox = { ...inbox, from_the_future: [] };
  await page.route('**/api/v1/technician/jobs', route => { asked++; if (asked === 2) { delete inbox.from_the_future; } return route.fulfill({ headers: { 'X-Skycar-Account': uuid('b'), 'X-Skycar-Version': 'newer' }, json: { data: inbox } }); });
  await page.getByRole('button', { name: 'Refresh jobs' }).click(); await page.waitForEvent('load'); await booked.waitFor(); assert.equal(asked, 2);
  // Never in a circle: when the new page can't read it either, it says so.
  inbox = { ...inbox, from_the_future: [] };
  await page.getByRole('button', { name: 'Refresh jobs' }).click(); await page.getByRole('heading', { name: 'We couldn’t load your jobs' }).waitFor(); assert.equal(asked, 3);
  assert.deepEqual(errors, []);
  console.log('PASS: jobs sorted by what comes next → 24-hour jobs first in gold → green tick only when paid → finished work in the profile by month → plain words when payments can’t be read (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
