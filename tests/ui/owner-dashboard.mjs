// The staff dashboard on a phone: figures, periods, links, refusal and empty state (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3224, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await context.newPage(), errors = [], asked = [];
  page.on('pageerror', error => errors.push(error.message));

  const request = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const sample = {
    period: 'month', generated_at: '2027-01-11T02:00:00Z', practice: true,
    money: { customers_paid_cents: 721050, payments: 11, refunded_cents: 53130, refunds: 1, technicians_paid_cents: 418000, jobs_paid_out: 8, kept_cents: 66000, gst_cents: 9500, held_now_cents: 183920, vouchers_sold_cents: 30000, extras_paid_cents: 12650, vouchers_unused_cents: 25000 },
    months: [['2026-08', 0], ['2026-09', 126500], ['2026-10', 303600], ['2026-11', 480700], ['2026-12', 594550], ['2027-01', 721050]].map(([month, cents]) => ({ month, cents })),
    bookings: { requests: 19, confirmed: 12, finished: 9, cancelled: 2 },
    now: { waiting_for_quotes: 3, customer_choosing: 2, to_confirm: 1, booked: 4, under_way: 1, cancellations: 0 },
    waiting: { payouts: 1, refunds: 0, voucher_refunds: 1, extras_to_refund: 0, applications: 2, memberships: 0 },
    technicians: [{ name: 'Synthetic Panel Care', jobs: 5, value_cents: 316250, rating: 4.8, ratings: 4, problems: 0 }, { name: 'Example Dent Repair', jobs: 3, value_cents: 189750, rating: 4, ratings: 2, problems: 1 }],
    complaints: { reported: 2, low_ratings: 1, rating: 4.5, ratings: 6, with_support: 1, being_fixed: 0, open: [{ request_id: request, technician: 'Example Dent Repair', details: 'The new paint is a slightly different shade.', with_support: true, reported_at: '2027-01-09T02:00:00Z' }] },
  };
  const none = value => Array.isArray(value) ? [] : typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, none(inner)])) : 0;
  const empty = { ...none(sample), period: 'week', generated_at: sample.generated_at, practice: false, months: sample.months.map(item => ({ ...item, cents: 0 })), complaints: { ...none(sample.complaints), rating: null } };
  let status = 200;
  // Reports about technicians (D-065) come from their own API.
  const expertId = 'ffffffff-ffff-4fff-8fff-ffffffffffff', pausing = [];
  let pauses = [{ expert_id: expertId, business_name: 'Example Dent Repair', paused: null, before: [], jobs: [{ request_id: request, customer: 'Test Customer', starts_at: '2027-01-12T02:00:00Z', state: 'scheduled' }] }];
  await page.route('**/api/v1/operations/technician-pauses', route => {
    if (route.request().method() === 'POST') { const body = route.request().postDataJSON(); pausing.push(body); pauses = [{ ...pauses[0], paused: body.paused ? { at: '2027-01-11T02:00:00Z', by: 'staff@skycar.test', reason: body.reason } : null }]; }
    return route.fulfill({ json: { data: { technicians: pauses } } });
  });
  const reportId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', closing = [];
  let reports = { open: 0, items: [] }, reportsDown = false;
  await page.route('**/api/v1/operations/technician-reports', route => {
    if (status === 403 || reportsDown) return route.fulfill({ status: status === 403 ? 403 : 503, json: { error: { message: 'Reports about technicians could not be checked. Please try again.' } } });
    if (route.request().method() === 'POST') { const body = route.request().postDataJSON(); closing.push(body); reports = { open: 0, items: [{ ...reports.items[0], closed_at: sample.generated_at, note: body.note }] }; }
    return route.fulfill({ json: { data: reports } });
  });
  await page.route('**/api/v1/operations/dashboard?**', async route => {
    const period = new URL(route.request().url()).searchParams.get('period'); asked.push(period);
    if (status !== 200) return route.fulfill({ status, json: { error: { message: status === 403 ? 'Only Skycar staff can open the dashboard.' : 'The dashboard could not be loaded. Please try again.' } } });
    // The slow answer for a period that is no longer chosen must not replace the current one.
    if (period === 'all') await new Promise(done => setTimeout(done, 600));
    return route.fulfill({ json: { data: period === 'week' ? empty : { ...sample, period } } }).catch(() => {});
  });

  await page.goto(`${origin}/operations/dashboard`);
  await page.getByRole('heading', { name: 'Money this month' }).waitFor();
  for (const text of ['$7,210.50', '$531.30', '$4,180.00', '$660.00', 'Held right now: $1,839.20', 'Practice payments only: no real money has moved.']) await page.getByText(text).first().waitFor();
  await page.getByText('That includes $300.00 for gift vouchers sold and $126.50 for extra work.').waitFor();
  await page.getByRole('heading', { name: 'Gift vouchers not used yet: $250.00' }).waitFor();
  await page.getByText('leaves $565.00 before Stripe’s card fees').waitFor();
  assert.deepEqual(await page.locator('.dashboard-todo a').allTextContents(), ['1 complaint needs Skycar support', '1 booking to confirm', '1 finished job where the technician hasn’t been paid yet', '1 gift voucher refund not confirmed by Stripe yet', '2 technicians applying to join Skycar']);
  // Staff pages share their parts with the black technician pages, and stay white (D-046).
  assert.deepEqual(await page.evaluate(() => ['.technician-shell', '.technician-panel'].map(part => getComputedStyle(document.querySelector(part)).backgroundColor)), ['rgb(247, 247, 248)', 'rgb(255, 255, 255)']);
  for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); }
  await page.screenshot({ path: `${shots}/owner-dashboard.png`, fullPage: true });
  assert.equal(await page.getByRole('link', { name: 'Open this job' }).getAttribute('href'), `/operations/care?request=${request}`);

  await page.getByRole('button', { name: 'All time' }).click();
  await page.getByRole('button', { name: '7 days' }).click();
  await page.getByText('Nothing is waiting for you.').waitFor();
  await page.waitForTimeout(800);
  await page.getByRole('heading', { name: 'Money in the last 7 days' }).waitFor();
  assert.equal(await page.getByText('Practice payments only').count(), 0);
  assert.equal(await page.getByText('Gift vouchers not used yet').count(), 0);
  await page.getByText('No open complaints.').waitFor();
  assert.deepEqual([asked[0], ...asked.slice(-2)], ['month', 'all', 'week']);

  status = 503;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  await page.getByRole('heading', { name: 'Money in the last 7 days' }).waitFor();
  status = 403;
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('link', { name: 'Sign in with a Skycar staff account' }).waitFor();
  assert.equal(await page.getByText('Held right now').count(), 0, 'figures are cleared once access is refused');

  // A new report about a technician is the first thing staff see, with where to look and who to call.
  status = 200;
  reports = { open: 1, items: [{ id: reportId, request_id: request, expert_id: expertId, technician: 'Example Dent Repair', reason: 'behaviour', details: 'Shouted at me in the driveway.', reported_at: '2027-01-10T02:00:00Z', others: 1, closed_at: null, note: null }] };
  await page.reload();
  const panel = page.locator('#reports');
  await panel.getByRole('heading', { name: '1 customer report about a technician' }).waitFor();
  await page.getByRole('heading', { name: 'Needs you now' }).waitFor();
  assert.equal(await page.locator('.dashboard-todo a').first().textContent(), '1 customer report about a technician');
  for (const text of ['Shouted at me in the driveway.', 'There is 1 other report about this technician', 'New reports show up only here']) await panel.getByText(text).waitFor();
  assert.equal(await panel.getByRole('link', { name: /Open this job/ }).getAttribute('href'), `/operations/care?request=${request}`);
  for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `reports fit ${width}`); }
  await page.screenshot({ path: `${shots}/report-staff.png` });
  // Pausing shows the booked jobs first, asks for a reason, and can be undone.
  await panel.getByText('Pause this technician').click();
  await panel.getByText('1 booked job', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('link', { name: /^Test Customer, Tue/ }).getAttribute('href'), `/operations/care?request=${request}`);
  await panel.getByRole('button', { name: 'Yes, pause Example Dent Repair' }).click();
  assert.equal(pausing.length, 0, 'not without a reason');
  await panel.getByLabel('Why? Only staff see this.').fill('Shouted at a customer.');
  await page.setViewportSize({ width: 320, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'pause fits 320'); await page.setViewportSize({ width: 390, height: 844 });
  await panel.locator('.pause-control').screenshot({ path: `${shots}/pause-confirm.png` });
  await panel.getByRole('button', { name: 'Yes, pause Example Dent Repair' }).click();
  const paused = page.getByRole('region', { name: 'Paused technicians' });
  await paused.getByText('Why: Shouted at a customer.').waitFor(); await paused.getByRole('link', { name: /^Test Customer/ }).waitFor();
  await panel.getByText('Example Dent Repair is paused.').waitFor();
  await paused.screenshot({ path: `${shots}/pause-on.png` });
  await paused.getByText('Undo the pause', { exact: true }).click();
  await paused.getByRole('button', { name: 'Yes, undo the pause' }).click();
  await panel.getByText('Pause this technician').waitFor();
  assert.deepEqual(pausing, [{ expert_id: expertId, paused: true, reason: 'Shouted at a customer.' }, { expert_id: expertId, paused: false }]);
  await panel.getByLabel('What did you do about it?').fill('Called the customer, paused the technician.');
  await panel.getByRole('button', { name: 'Mark as dealt with' }).click();
  await panel.getByText('No open reports.').waitFor();
  assert.deepEqual(closing, [{ id: reportId, note: 'Called the customer, paused the technician.' }]);
  await page.locator('.dashboard-todo').waitFor();
  assert.equal(await page.locator('.dashboard-todo a', { hasText: 'report' }).count(), 0);
  // Trouble with reports is said out loud, and never hides the figures.
  reportsDown = true;
  await page.reload();
  await panel.getByText('could not be checked').waitFor();
  await page.getByRole('heading', { name: 'Money this month' }).waitFor();

  // A complaint opens its own job on the requests page.
  const opened = [];
  await page.route('**/api/v1/operations/care**', route => {
    const id = new URL(route.request().url()).searchParams.get('id'); if (id) opened.push(id);
    const headers = { 'X-Skycar-Account': 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
    return route.fulfill({ headers, json: { data: id ? { id, kind: 'guest', state: 'review', revision: 0, request: { vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the bumper', created_at: sample.generated_at }, details: { name: 'Test Customer' }, quotes: [], selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' } }
      : { queue: [], experts: [], integrations: { assessment: 'Synthetic', payments: 'Synthetic', notifications: 'Synthetic' } } } });
  });
  await page.goto(`${origin}/operations/care?request=${request}`);
  await page.getByRole('heading', { name: 'Synthetic Mazda 3' }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(300);
  assert.deepEqual(opened, [request], 'opened once, not again on every refresh');
  assert.deepEqual(errors, []);
  console.log('Owner dashboard UI passed');
} finally { await browser?.close(); server.kill(); }
