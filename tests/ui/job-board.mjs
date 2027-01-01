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
  await page.route(/\/api\/v1\/technician\//, route => {
    const headers = { 'X-Skycar-Account': uuid('b') }, path = new URL(route.request().url()).pathname, found = jobs.find(item => path.endsWith(`/jobs/${item.id}`));
    if (path === '/api/v1/technician/jobs') return route.fulfill({ headers, json: { data: inbox } });
    if (found) return route.fulfill({ headers, json: { data: { profile, job: { ...found, photos: [] }, own_quotes: [], estimate } } });
    return route.fulfill({ status: 404, json: { error: { message: 'Not part of this test', retryable: false } } });
  });
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
  const section = name => page.getByRole('region', { name });
  const border = locator => locator.evaluate(node => getComputedStyle(node).borderTopColor);

  await page.goto(`${origin}/technician/jobs`);
  await page.getByRole('heading', { name: '2 customers are waiting for your price' }).waitFor();
  // Every job is in one place only, in the order the technician needs them.
  assert.deepEqual(await page.locator('.technician-shell h2').evaluateAll(all => all.map(node => node.textContent).slice(0, 5)), ['Needs you', '2 customers are waiting for your price', 'Booked jobs', 'Waiting for the customer']);
  for (const { vehicle } of jobs.filter(job => !/Jazz|Golf/.test(job.vehicle))) assert.equal(await page.getByText(vehicle, { exact: true }).count(), 1, vehicle);
  assert.equal(await page.getByText(/Jazz|Golf/).count(), 0, 'finished jobs are on the profile');
  assert.match(await page.getByRole('navigation', { name: 'Your jobs at a glance' }).innerText(), /1\s*needs you[\s\S]*2\s*to price[\s\S]*3\s*booked[\s\S]*1\s*waiting for the customer/);

  // The 24-hour job comes first, in gold, although the other customer asked earlier.
  const gold = 'rgb(220, 182, 92)', cards = page.locator('.quick-card');
  assert.match(await cards.first().innerText(), /24-hour job[\s\S]*Kia Cerato/); assert.equal(await border(cards.first()), gold); assert.notEqual(await border(cards.nth(1)), gold);

  await section('Needs you').getByRole('link', { name: /Corolla.*The customer suggested a time.*New message/ }).waitFor();
  const booked = section('Booked jobs');
  assert.match(await booked.innerText(), /Today[\s\S]*11:00[\s\S]*i30[\s\S]*Confirmed and paid[\s\S]*2:00[\s\S]*Ranger[\s\S]*Wednesday 13 January[\s\S]*CX-5[\s\S]*Not paid yet[\s\S]*Rain likely/);
  assert.equal(await border(booked.locator('.board-job').first()), gold);
  assert.equal(await booked.getByText('✓').count(), 2); // Never for the unpaid one.
  assert.equal(await page.getByText('Leaving now?', { exact: false }).count(), 1); await booked.getByRole('link', { name: /i30.*Leaving now\?/ }).waitFor(); // Only the first one today.
  await fits(); await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/job-board.png`, fullPage: true });
  await booked.scrollIntoViewIfNeeded(); await booked.screenshot({ path: `${shots}/job-board-booked.png` });

  // Finished work is kept in the profile by month, with only the newest month open. The count here leads there.
  await mockSettings(page, uuid('b'));
  await page.getByRole('link', { name: /2\s*finished/ }).click(); await page.waitForURL('**/technician/profile#finished');
  const mine = section('Your finished jobs'), older = mine.getByRole('link', { name: /VW Golf/ });
  await mine.getByRole('link', { name: /Honda Jazz.*Finished/ }).waitFor(); assert.match(await mine.innerText(), /January 2027\s*1 job[\s\S]*December 2026\s*1 job/);
  assert.equal(await older.isVisible(), false); await mine.getByText('December 2026').click(); await older.waitFor();
  await mine.screenshot({ path: `${shots}/job-board-profile.png` });
  for (const width of [320, 1280]) { await page.setViewportSize({ width, height: 900 }); await fits(); }
  await page.goto(`${origin}/technician/jobs`); await booked.waitFor(); await page.screenshot({ path: `${shots}/job-board-wide.png`, fullPage: true });
  await page.getByRole('link', { name: /Ford Ranger/ }).click(); await page.waitForURL(`**/technician/jobs/${uuid(5)}`);

  // When the payments can't be read, nothing is called paid.
  inbox = { ...inbox, marks: undefined }; await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`${origin}/technician/jobs`);
  await booked.getByText('Booked', { exact: true }).first().waitFor(); assert.equal(await page.getByText('Confirmed and paid').count(), 0);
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
