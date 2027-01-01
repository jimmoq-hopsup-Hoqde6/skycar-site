// Mocked browser acceptance: the customer's itemised invoice for an insurer, and the technician's price split.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 3247, origin = `http://127.0.0.1:${port}`, id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', now = '2026-12-22T23:05:00Z', account = `guest:${id}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...(process.env.SKYCAR_SHOTS ? { deviceScaleFactor: 2 } : {}) });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const shot = (name, target) => process.env.SKYCAR_SHOTS ? target.screenshot({ path: `${process.env.SKYCAR_SHOTS}/${name}.png` }) : null;
  const fits = async () => { for (const width of [320, 390, 1440]) { await page.setViewportSize({ width, height: 900 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `fits ${width}`); } await page.setViewportSize({ width: 390, height: 844 }); };

  // ---- The customer ----
  const invoices = [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', number: 1001, kind: 'invoice', gst: true, issued_at: now, total_cents: 75900, vehicle: 'Toyota Corolla 2020', vehicle_id: null, saved: false }];
  let service = 'repair', paper = { number: 1001, claim_number: null, registration: null, can_split: true, split_asked_at: null, split_at: null, technician: 'Sample Repairs', can_send: false, reply_to: null, sends: [] };
  const posted = []; let refuse = true;
  await page.route(`**/api/v1/care/journey/${id}`, route => route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { id, kind: 'guest', state: 'completed', revision: 3, request: { vehicle: 'Toyota Corolla 2020', service, description: 'Scratch on the front guard', created_at: now }, details: { name: 'Pat Example', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, quotes: [], selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: 'confirmed' }, invoices } } }));
  await page.route(`**/api/v1/care/journey/${id}/insurer-invoice*`, route => {
    const headers = { 'X-Skycar-Account': account }, request = route.request();
    if (new URL(request.url()).searchParams.has('download')) return route.fulfill({ body: '%PDF-1.4', contentType: 'application/pdf', headers: { 'Content-Disposition': 'attachment; filename="Skycar-itemised-repair-invoice-1001.pdf"' } });
    if (request.method() === 'POST') {
      const body = request.postDataJSON(); posted.push(body);
      if (body.action === 'ask_split') paper = { ...paper, split_asked_at: now };
      if (body.action === 'details') paper = { ...paper, claim_number: body.claim_number || null, registration: body.registration || null };
      if (body.action === 'send') {
        if (refuse) { refuse = false; return route.fulfill({ status: 409, json: { error: { code: 'EMAIL_NOT_SENT', message: 'That email didn’t go.', retryable: false } } }); }
        paper = { ...paper, sends: [{ email: body.email, status: 'sent', created_at: now }] };
      }
    }
    return route.fulfill({ headers, json: { data: paper } });
  });
  await page.goto(`${origin}/care/journey/${id}`);
  const panel = page.getByRole('region', { name: 'Claiming this back?' });
  await panel.waitFor();
  assert.equal(await panel.getByText('Email it from Skycar').count(), 0, 'sending is hidden while it is off');
  const [download] = await Promise.all([page.waitForEvent('download'), panel.getByRole('link', { name: 'Download itemised invoice' }).click()]);
  assert.equal(download.suggestedFilename(), 'Skycar-itemised-repair-invoice-1001.pdf');
  await shot('customer-start', panel);
  await panel.getByRole('button', { name: 'Ask for the price split' }).click();
  await panel.getByText('We asked Sample Repairs on 23 December 2026').waitFor();
  await panel.getByRole('button', { name: 'Add claim details' }).click();
  await panel.getByLabel('Claim number').fill('CLM-42'); await panel.getByLabel('Number plate').fill('EXAMPLE');
  await panel.getByRole('button', { name: 'Save' }).click();
  await panel.getByText('Claim number CLM-42 · Number plate EXAMPLE').waitFor();

  paper = { ...paper, split_at: now, can_send: true, reply_to: 'pat@example.com' };
  await page.reload();
  await panel.getByText('Sample Repairs split the price on 23 December 2026').waitFor();
  await panel.getByText('Replies go to you at pat@example.com').waitFor();
  await panel.getByLabel('Their email address').fill('Claims@Example.com');
  await panel.getByRole('button', { name: 'Send the invoice' }).click();
  await panel.getByRole('alert').getByText('That email didn’t go.').waitFor();
  await panel.getByRole('button', { name: 'Send the invoice' }).click();
  await panel.getByText('Sent to claims@example.com.').waitFor();
  const sends = posted.filter(body => body.action === 'send');
  assert.equal(sends.length, 2); assert.equal(sends[0].id, sends[1].id, 'a second try is the same email');
  assert.equal(await panel.getByLabel('Their email address').inputValue(), '');
  await shot('customer-sent', panel);
  await fits();
  service = 'cleaning'; await page.reload();
  await page.getByRole('heading', { name: 'Your invoice', exact: true }).waitFor();
  assert.equal(await panel.count(), 0, 'not for cleaning');

  // ---- The technician ----
  const lines = [{ source: 'booking', description: 'Repair: Right front guard, Right front door.', technician_price_cents: 60000 }, { source: 'extra-1', description: 'Dent under the mirror', technician_price_cents: 10050 }];
  let request = { lines, split: null, split_at: null, suggestions: ['Right front guard (dent)', 'Right front door (scratch)'] }; const saved = [];
  await page.route(`**/api/v1/technician/jobs/${id}`, route => route.fulfill({ headers: { 'X-Skycar-Account': expert }, json: { data: {
    profile: { expert_id: expert, business_name: 'Sample Repairs', description: 'Synthetic repair specialist.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' },
    job: { id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Scratch on the front guard', postcode: '5000', state: 'completed', access: 'selected', created_at: now, appointment: { starts_at: now, ends_at: '2026-12-23T02:05:00Z' }, contact: { name: 'Pat Example', address: '1 Test Street', suburb: 'Adelaide', postcode: '5000' }, photos: [] },
    own_quotes: [], arrival_photos: [], completion_photos: [] } } }));
  await page.route(`**/api/v1/technician/jobs/${id}/price-split`, route => {
    if (route.request().method() === 'POST') { const { split } = route.request().postDataJSON(); saved.push(split); request = { ...request, split, split_at: now }; }
    return route.fulfill({ headers: { 'X-Skycar-Account': expert }, json: { data: request } });
  });
  await page.goto(`${origin}/technician/jobs/${id}`);
  const form = page.locator('#price-split');
  await form.getByRole('heading', { name: 'Split your price for the insurer' }).waitFor();
  const send = form.getByRole('button', { name: 'Send the price split' }), part = (name, index) => form.getByRole('group', { name: `${name} item ${index}` });
  assert.equal(await part('Quote', 1).getByLabel('What you did').inputValue(), 'Repair right front guard (dent)');
  await part('Quote', 1).getByLabel('Labour').fill('250'); await part('Quote', 1).getByLabel('Paint').fill('100.50');
  await form.getByText('$249.50 left to split.').waitFor();
  assert.ok(await send.isDisabled());
  await part('Quote', 2).getByLabel('Labour').fill('abc');
  await form.getByText('Use numbers only').first().waitFor();
  await part('Quote', 2).getByLabel('Labour').fill('249.50');
  await part('Extra work', 1).getByLabel('Labour').fill('100.51');
  await form.getByText('$0.01 too much.').waitFor();
  assert.ok(await send.isDisabled());
  await part('Extra work', 1).getByLabel('Labour').fill('100.50');
  await shot('technician-split', form);
  await fits();
  await send.click();
  await form.getByRole('heading', { name: 'Price split sent' }).waitFor();
  assert.deepEqual(saved[0].map(item => [item.source, item.labour_cents, item.paint_cents, item.parts_cents]), [['booking', 25000, 10050, 0], ['booking', 24950, 0, 0], ['extra-1', 10050, 0, 0]]);
  await form.getByRole('button', { name: 'Correct it' }).click();
  assert.equal(await part('Quote', 1).getByLabel('Paint').inputValue(), '100.50');
  request = null; await page.reload();
  await page.getByRole('heading', { name: 'Work completed' }).waitFor(); await page.getByText('Work completed').first().waitFor();
  assert.equal(await form.count(), 0, 'hidden until the customer asks');
  assert.deepEqual(errors, []);
  console.log('PASS: customers download and send an itemised invoice, and technicians split their price only when asked.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
