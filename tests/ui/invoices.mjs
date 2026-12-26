// Mocked browser acceptance: invoices on a finished booking and in the Garage.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3231', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', user = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', now = '2026-12-22T23:05:00Z';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3231'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...(process.env.SKYCAR_SHOTS ? { deviceScaleFactor: 2 } : {}) });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const shot = name => process.env.SKYCAR_SHOTS ? page.screenshot({ path: `${process.env.SKYCAR_SHOTS}/${name}.png`, fullPage: true }) : null;

  const car = '00000000-0000-4000-8000-000000000001';
  const row = (number, more = {}) => ({ id: `dddddddd-dddd-4ddd-8ddd-dddddddd${number}`, number, kind: 'invoice', gst: true, issued_at: now, total_cents: 75900, vehicle: 'Toyota Corolla 2020', vehicle_id: null, saved: false, ...more });
  let invoices = [row(1001)], signedIn = false, account = `guest:${id}`;
  const journey = () => ({ id, kind: 'guest', state: 'completed', revision: 3, request: { vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Scratch on the rear bumper', created_at: now }, details: { name: 'Pat Example', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, quotes: [], selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: 'awaiting_review' }, ...(invoices.length ? { invoices } : {}) });
  // The invoice comes with the customer's sign-off (D-023).
  let waiting = true;
  await page.route(`**/api/v1/care/journey/${id}`, route => {
    const headers = { 'X-Skycar-Account': account };
    if (route.request().method() === 'POST') {
      assert.deepEqual(route.request().postDataJSON(), { action: 'confirm_completion', payload: {} });
      waiting = false;
      return route.fulfill({ json: { data: { id, state: 'completed', revision: 4, review_state: 'confirmed', replayed: false } }, headers });
    }
    return route.fulfill({ json: { data: waiting ? { ...journey(), completion_review: { state: 'awaiting_review' }, invoices: undefined, invoice_next: true } : journey() }, headers });
  });
  await page.route(`**/api/v1/care/journey/${id}/invoice*`, route => {
    if (route.request().method() === 'GET') return route.fulfill({ body: '%PDF-1.4', contentType: 'application/pdf', headers: { 'Content-Disposition': 'attachment; filename="Skycar-tax-invoice-1001.pdf"' } });
    if (!signedIn) return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Sign in' } } });
    invoices = invoices.map(item => ({ ...item, saved: true }));
    return route.fulfill({ json: { data: { saved: true } }, headers: { 'X-Skycar-Account': account } });
  });

  await page.goto(`${origin}/care/journey/${id}`);
  await page.getByRole('heading', { name: 'Sign off the repair to get your invoice' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Your invoice', exact: true }).count(), 0);
  assert.equal(await page.locator('[aria-current=step]').innerText().then(text => text.split('\n').at(-1)), 'Sign off');
  await shot('sign-off');
  await page.getByRole('button', { name: 'Sign off the repair' }).click();
  await page.getByRole('heading', { name: 'Your invoice', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'booking-invoices', 'the invoice is brought to the customer');
  await page.getByText('23 December 2026 · $759.00').waitFor();
  await shot('booking-invoice');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download Tax invoice 1001 as a PDF' }).click()]);
  assert.equal(download.suggestedFilename(), 'Skycar-tax-invoice-1001.pdf');
  assert.ok(download.url().endsWith(`/invoice?invoice=${invoices[0].id}`));
  await page.getByRole('button', { name: 'Save to my Garage' }).click();
  await page.getByText('To keep it in your Garage').waitFor();
  signedIn = true;
  await page.getByRole('button', { name: 'Save to my Garage' }).click();
  await page.getByText('Saved in your Garage').waitFor();
  // Nothing is shown before an invoice exists.
  invoices = []; await page.reload();
  await page.getByRole('heading', { name: 'Your service is complete' }).waitFor();
  assert.equal(await page.getByText('Your invoice').count(), 0);

  let garage = { on: true, invoices: [row(1003, { vehicle_id: car, kind: 'adjustment', saved: true }), row(1002, { vehicle_id: car, saved: true }), row(1001, { vehicle: 'Mazda CX-5 2022', saved: true })] }, failing = true;
  await page.route(/\/api\/v1\/garage\/vehicles(?:\?.*)?$/, route => route.fulfill({ json: { data: { items: [{ id: car, make: 'Toyota', model: 'Corolla', variant: null, year: 2020, registration: null, registration_state: null, revision: 1, archived_at: null, created_at: now, updated_at: now }], nextCursor: null }, meta: { accountId: user } } }));
  await page.route('**/api/v1/garage/invoices', route => failing ? route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'x' } } }) : route.fulfill({ json: { data: garage }, headers: { 'X-Skycar-Account': account } }));
  account = user;
  await page.goto(`${origin}/garage`);
  await page.getByText('We couldn’t load your invoices.').waitFor();
  failing = false;
  await page.getByText('We couldn’t load your invoices.').getByRole('button', { name: 'Try again' }).click();
  const section = page.getByRole('region', { name: 'Invoices' });
  await section.getByRole('heading', { name: 'Mazda CX-5 2022' }).waitFor();
  assert.deepEqual(await section.getByRole('listitem').locator('span').allInnerTexts().then(all => all.map(text => text.split('\n')[0])), ['Adjustment note 1003', 'Tax invoice 1002', 'Tax invoice 1001']);
  assert.equal(await section.getByRole('link', { name: /Tax invoice 1002/ }).getAttribute('href'), `/api/v1/garage/invoices/${row(1002).id}`);
  await shot('garage-invoices');
  for (const width of [320, 390, 1440]) { await page.setViewportSize({ width, height: 900 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `fits ${width}`); }
  // Someone else's answer is never shown.
  account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; await page.reload();
  await page.getByText('We couldn’t load your invoices.').waitFor();
  assert.equal(await page.getByText('Tax invoice 1002').count(), 0);
  account = user; garage = { on: true, invoices: [] }; await page.reload();
  await page.getByText('When you sign off a job, its invoice appears here.').waitFor();
  garage = { on: false, invoices: [] }; await page.reload();
  await page.getByRole('heading', { name: 'Corolla' }).waitFor(); await page.waitForTimeout(300);
  assert.equal(await page.getByRole('heading', { name: 'Invoices' }).count(), 0, 'hidden while invoices are off');
  assert.deepEqual(errors, []);
  console.log('PASS: invoices download from the booking and the Garage, guests can save theirs, and nothing shows while they are off.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
