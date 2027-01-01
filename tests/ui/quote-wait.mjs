// Mocked browser acceptance: the wait for a quote updates by itself, says when to expect the next step, and never loses what is being typed (D-030).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3229', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = `guest:${id}`, shots = process.env.SCREENSHOT_DIR;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3229'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // 1:30 pm on a Tuesday in Adelaide.
  const start = Date.parse('2027-01-12T03:00:00Z'), at = minutes => new Date(start + minutes * 60000).toISOString();
  await page.clock.install({ time: start });
  const quote = (n, name, price) => ({ id: `${n}`.repeat(8) + '-1111-4111-8111-111111111111', expert_id: `${n}`.repeat(8) + '-2222-4222-8222-222222222222', expert_name: name, expert_description: 'Repairer', scope_summary: 'Repaint the front bumper.', total_price_cents: price, currency: 'AUD', status: 'issued', expires_at: at(1440), starts_at: at(2880), ends_at: at(3120),
    technician: { rating_average: 4.8, rating_count: 12, jobs_completed: 34, next_available: '2027-01-14' } });
  const wait = extra => ({ kind: 'quote', asked: 4, asked_first: false, due_at: at(60), chased: false, emails: true, ...extra });
  let journey = {}, reads = 0;
  await page.route(`**/api/v1/care/journey/${id}`, route => { reads++; return route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { id, kind: 'guest', state: 'review', revision: 1,
    request: { vehicle: 'Mazda 3 2021', service: 'repair', description: 'Scratch on the front bumper', created_at: at(0) }, details: { name: 'Test Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' },
    quotes: [], selected_quote_id: null, appointment: null, events: [], photos: [1], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' }, ...journey } } }); });
  await page.route(`**/api/v1/care/journey/${id}/photos/1`, route => route.fulfill({ headers: { 'X-Skycar-Account': account }, contentType: 'image/webp', body: readFileSync('public/images/quote-sample-scratch.webp') }));
  const box = page.getByRole('region', { name: 'Quote status' });
  const shot = async (name, target = box) => { if (shots) { await target.scrollIntoViewIfNeeded(); await target.screenshot({ path: `${shots}/${name}.png` }); } };
  const fits = async () => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}px`); } };
  // The next step arrives by itself: nothing is pressed.
  const next = async (change, seconds = 16) => { journey = change; await page.clock.runFor(seconds * 1000); };

  await page.goto(`${origin}/care/journey/${id}`);
  await box.getByRole('heading', { name: 'Connecting you to available technicians' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.quote-wait img')?.naturalWidth > 0);
  await fits(); await shot('1-connecting');

  // A name being typed survives the update.
  const name = page.getByLabel(/name/i).first();
  await name.fill('Test Customer Junior');
  await next({ wait: wait() }, 5);
  await box.getByRole('heading', { name: 'Sent to 4 technicians near you' }).waitFor();
  await box.getByText('We aim to have your first quote by 2:30 pm.').waitFor();
  await box.getByText('We’ll email you when a technician sends a quote.').waitFor();
  assert.equal(await name.inputValue(), 'Test Customer Junior');
  assert.ok(await name.evaluate(node => node === document.activeElement), 'still typing');
  await fits(); await shot('2-sent');

  await next({ wait: wait({ emails: false }) });
  // This line only shows while email is off, so it is there once the update has arrived.
  await box.getByText('Your request is saved.').waitFor();
  await box.getByText('To find it again, open Skycar on this phone and tap My Jobs.').waitFor();
  assert.equal(await box.getByText('We’ll email you').count(), 0, 'no promise of an email while email is off');

  await next({ wait: wait({ asked: 0, chased: true }) });
  await box.getByRole('heading', { name: 'No technician near you is free yet' }).waitFor();
  await shot('3-nobody');

  await next({ wait: wait({ due_at: at(-1) }) });
  await box.getByRole('heading', { name: 'This is taking longer than it should' }).waitFor();
  assert.equal(await box.getByText('staff have been told').count(), 0);
  await next({ wait: wait({ due_at: at(-1), chased: true }) });
  await box.getByText('Skycar staff have been told to follow it up').waitFor();
  await fits(); await shot('4-late');

  // Overnight.
  await next({ wait: wait({ due_at: '2027-01-12T22:30:00Z' }) });
  await box.getByText('We aim to have your first quote by 9:00 am tomorrow.').waitFor();

  await next({ wait: wait({ asked: 1, asked_first: true, due_at: at(120) }), asked_first: { name: 'Paint Studio', until: at(120), waiting: true } });
  await box.getByRole('heading', { name: 'Sent to Paint Studio' }).waitFor();

  // Quotes arrive one by one, and a new one never closes the one being booked.
  const one = quote(1, 'Paint Studio', 52000), two = quote(2, 'Bumper Works', 47500);
  await next({ state: 'quotes_ready', quotes: [one], wait: wait() });
  await page.getByText('1 of 4 technicians has sent a quote. Choose now, or wait for more.').waitFor();
  await page.waitForTimeout(700);
  await shot('5-first-quote', page.locator('.journey-section'));
  await page.getByRole('button', { name: /^Book / }).click();
  await page.getByLabel('Service street address').fill('1 Example Street');
  await next({ state: 'quotes_ready', quotes: [one, two], wait: wait() });
  await page.getByText('2 of 4 technicians have sent a quote.').waitFor();
  assert.equal(await page.getByLabel('Service street address').inputValue(), '1 Example Street');

  // A chosen quote says when it will be confirmed, and the confirmation arrives by itself too.
  const booked = { quotes: [{ ...one, status: 'selected' }], selected_quote_id: one.id, appointment: { starts_at: one.starts_at, ends_at: one.ends_at } };
  await next({ ...booked, state: 'booking_requested', wait: wait({ kind: 'booking' }) });
  await page.getByText('We aim to confirm it by 2:30 pm.').waitFor();
  await fits(); await shot('6-confirming', page.locator('.journey-status'));
  await next({ ...booked, state: 'scheduled' });
  await page.getByRole('heading', { name: 'Last step: pay to secure your booking' }).waitFor();

  // Nothing is asked again once the wait is over.
  const before = reads;
  await page.clock.runFor(60000);
  assert.equal(reads, before);
  assert.deepEqual(errors, []);
  console.log('quote wait: ok');
} finally { await browser?.close(); server.kill(); }
