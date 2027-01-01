// Cancelling together (D-028): one side asks, the other agrees or says no. Mock API, on the customer's, technician's and staff pages.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 3241, origin = `http://127.0.0.1:${port}`;
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const customer = `guest:${id}`, staff = 'operations-admin';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [], sent = [];
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const now = at(0);

  let state = 'in_progress', offer = null, on = true, loseReply = false;
  const view = () => on ? { cancel_together: { possible: ['scheduled', 'in_progress'].includes(state), offer } } : {};
  const command = (side, account) => async route => {
    const body = route.request().postDataJSON(); sent.push({ side, ...body });
    if (body.action === 'offer' && offer?.id !== body.id) offer = { id: body.id, by: side, reason: body.reason, status: 'open' };
    if (body.action === 'agree') { offer = { ...offer, status: 'agreed' }; state = 'cancelled'; }
    if (body.action === 'end') offer = { ...offer, status: offer.by === side ? 'withdrawn' : 'declined' };
    if (loseReply) { loseReply = false; return route.abort('failed'); }
    return route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { status: offer.status } } });
  };
  const snapshot = () => ({
    id, kind: 'guest', state, revision: 3, request: { vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Dent in the front guard', created_at: now },
    details: { name: 'Synthetic Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' },
    quotes: [{ id: quoteId, expert_id: expert, expert_name: 'Sample Technician', expert_description: 'Synthetic repair specialist.', scope_summary: 'Repair and repaint the front guard', total_price_cents: 63250, currency: 'AUD', status: 'issued', expires_at: at(48), starts_at: at(-1), ends_at: at(2) }],
    selected_quote_id: quoteId, appointment: { starts_at: at(-1), ends_at: at(2) }, events: [], photos: [], completion_photos: [], completion_review: { state: null },
    payment: state === 'cancelled' ? { status: 'refunding', amount_cents: 63250 } : { status: 'held', amount_cents: 63250, held_at: now }, ...view(),
  });
  await context.route(/\/api\/v1\/care\/journey\/[^/]+$/, route => route.fulfill({ headers: { 'X-Skycar-Account': customer }, json: { data: snapshot() } }));
  await context.route(/\/api\/v1\/care\/journey\/[^/]+\/cancel-together$/, command('customer', customer));
  await context.route(/\/api\/v1\/technician\/jobs\/[^/]+\/cancel-together$/, command('technician', expert));
  const declinedExtra = [{ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', description: 'The dent goes into the front door too.', technician_price_cents: 20000, total_price_cents: 25300, status: 'declined', payment_status: 'none', created_at: now, paid_at: null }];
  for (const [url, account] of [[/\/api\/v1\/care\/journey\/[^/]+\/extra-work$/, null], [/\/api\/v1\/technician\/jobs\/[^/]+\/extra-work$/, expert]])
    await context.route(url, route => route.fulfill({ headers: { 'X-Skycar-Account': account ?? (route.request().headers().referer?.includes('/operations') ? staff : customer) },
      json: { data: { enabled: true, items: declinedExtra.map(({ technician_price_cents, ...item }) => account ? { ...item, technician_price_cents } : item) } } }));
  await context.route('**/api/v1/operations/care**', route => route.fulfill({ headers: { 'X-Skycar-Account': staff }, json: { data: new URL(route.request().url()).searchParams.has('id') ? snapshot()
    : { queue: [{ id, kind: 'guest', service: 'repair', description: 'Dent in the front guard', created_at: now, state }], experts: [], integrations: { assessment: 'Manual', payments: 'Test', notifications: 'In-app' } } } }));
  await context.route(/\/api\/v1\/technician\/jobs(?:\/[^/]+)?$/, route => {
    const headers = { 'X-Skycar-Account': expert };
    if (state === 'cancelled') return route.fulfill({ status: 404, headers, json: { error: { code: 'NOT_FOUND', message: 'This job is unavailable.', retryable: false } } });
    return route.fulfill({ headers, json: { data: {
      profile: { expert_id: expert, business_name: 'Sample Technician', description: 'Synthetic repair specialist.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' },
      job: { id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Dent in the front guard', postcode: '5000', state, access: 'selected', created_at: at(-24), appointment: { starts_at: at(-1), ends_at: at(2) }, contact: null, photos: [] },
      own_quotes: [], completion_photos: [], estimate: null, ...view(),
    } } });
  });

  const journey = `${origin}/care/journey/${id}`, job = `${origin}/technician/jobs/${id}`;
  const open = async url => {
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    return { page, panel: page.getByRole('region', { name: 'Cancel together' }) };
  };
  const shot = async (target, name) => { if (process.env.SKYCAR_SHOTS) await target.screenshot({ path: `${process.env.SKYCAR_SHOTS}/${name}.png`, style: 'nav{display:none!important}' }); };
  const fits = async ({ page }) => {
    for (const width of [320, 390, 1440]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `fits ${width}`); }
    await page.setViewportSize({ width: 390, height: 844 });
  };
  const ask = async ({ panel }, other, reason) => {
    await panel.getByText(`Ask the ${other} to cancel`).click();
    await panel.getByLabel('Why?').selectOption({ label: reason });
    await panel.getByRole('button', { name: 'Ask to cancel' }).click();
  };
  const needed = 'The job can’t be done properly without the extra work';

  // The customer asks and the technician says no: both pages keep the job, and the customer's updates by itself.
  const buyer = await open(journey), worker = await open(job);
  await ask(buyer, 'technician', 'The work isn’t needed any more');
  await buyer.panel.getByRole('heading', { name: 'Waiting for the technician’s answer' }).waitFor();
  assert.equal(await buyer.panel.getByRole('button', { name: /Agree/ }).count(), 0, 'nobody can agree for the other');
  await fits(buyer);
  await worker.panel.getByRole('heading', { name: 'The customer asks to cancel this job' }).waitFor({ timeout: 20000 });
  await fits(worker); await shot(worker.panel, 'technician-asked');
  await worker.panel.getByRole('button', { name: 'No, keep the job' }).click();
  await worker.panel.getByRole('heading', { name: 'Need to cancel this job?' }).waitFor();
  await buyer.panel.getByText('The technician said no, so the job goes ahead as booked.').waitFor({ timeout: 20000 });

  // Extra work was refused and the job can't be done without it: the technician asks. A lost answer still asks once.
  await worker.page.getByText(/ask the customer to cancel below/).waitFor();
  await buyer.page.getByText('You said no. Only the work in your quote goes ahead, at the same price.').waitFor();
  await worker.panel.getByText('Ask the customer to cancel').click();
  await worker.panel.getByLabel('Why?').selectOption({ label: needed });
  await fits(worker); await shot(worker.panel, 'technician-asks');
  loseReply = true;
  await worker.panel.getByRole('button', { name: 'Ask to cancel' }).click();
  await worker.panel.getByRole('heading', { name: 'Waiting for the customer’s answer' }).waitFor();
  assert.deepEqual(sent.at(-1), { side: 'technician', action: 'offer', id: offer.id, reason: 'extra_work' });

  // The customer agrees: the refund shows, and the technician is told to stop.
  await buyer.panel.getByRole('heading', { name: 'The technician asks to cancel this job' }).waitFor({ timeout: 20000 });
  await buyer.panel.getByText(needed).waitFor();
  await fits(buyer); await shot(buyer.panel, 'customer-agrees');
  await buyer.panel.getByRole('button', { name: 'Agree and get a full refund' }).click();
  await buyer.panel.getByRole('heading', { name: 'You both agreed to cancel' }).waitFor();
  assert.deepEqual(sent.at(-1), { side: 'customer', action: 'agree', id: offer.id });
  await fits(buyer); await shot(buyer.page, 'customer-cancelled');
  await worker.page.getByText('This job is cancelled. Don’t do any more work on it.').waitFor({ timeout: 20000 });
  await shot(worker.page, 'technician-cancelled');

  // Staff read what was agreed, and can't answer for anyone.
  const desk = await open(`${origin}/operations/care`);
  await desk.page.getByRole('button', { name: /^Repair ·/ }).click();
  await desk.panel.getByRole('heading', { name: 'They agreed to cancel' }).waitFor();
  assert.equal(await desk.panel.getByRole('button').count(), 0);
  await desk.page.close();

  // Switched off, neither side sees it, and the old advice returns.
  on = false; state = 'in_progress'; offer = null;
  await Promise.all([buyer.page.goto(journey), worker.page.goto(job)]);
  await worker.page.getByText(/stop and contact Skycar before you go on/).waitFor();
  await buyer.page.getByText('You said no.').waitFor();
  assert.equal(await buyer.panel.count() + await worker.panel.count(), 0);

  // A guest reports the technician to Skycar only (D-065): after a lost answer the same report goes again, and the technician's page stays the same.
  const reports = []; let lost = true;
  await context.route(/\/api\/v1\/care\/journey\/[^/]+\/report-technician$/, route => {
    reports.push([route.request().headers()['idempotency-key'], route.request().postData()]);
    if (lost) { lost = false; return route.abort('failed'); }
    return route.fulfill({ headers: { 'X-Skycar-Account': customer }, json: { data: { saved: true } } });
  });
  await worker.page.reload(); await worker.page.getByText(/stop and contact Skycar before you go on/).waitFor();
  const quiet = await worker.page.locator('main').innerText(), report = buyer.page.getByRole('region', { name: 'Report your technician' });
  await report.getByText('Report your technician').click();
  assert.equal(await report.getByRole('link', { name: '000' }).getAttribute('href'), 'tel:000');
  await report.getByLabel('What happened?').selectOption({ label: 'Rude, threatening or harassing' });
  await report.getByLabel(/Anything you want to add/).fill('Shouted at me in the driveway.');
  await fits(buyer); await shot(report, 'report-form');
  await report.getByRole('button', { name: 'Send to Skycar' }).click();
  await report.getByRole('button', { name: 'Send again' }).click();
  await report.getByRole('heading', { name: 'Skycar has your report' }).waitFor();
  await shot(report, 'report-sent');
  assert.equal(reports.length, 2); assert.deepEqual(reports[0], reports[1], 'the same report, so it is saved once');
  assert.deepEqual(JSON.parse(reports[0][1]), { expert_id: expert, reason: 'behaviour', details: 'Shouted at me in the driveway.' });
  await worker.page.reload(); await worker.page.getByText(/stop and contact Skycar before you go on/).waitFor();
  assert.equal(await worker.page.locator('main').innerText(), quiet);
  // Opened again, the booking doesn't say that a report was made.
  await buyer.page.reload(); await report.getByText('Report your technician').waitFor();
  assert.equal(await buyer.page.getByText('Skycar has your report').count(), 0);

  assert.deepEqual(errors, []);
  console.log('PASS: cancel together asked by either side, refused, agreed with a full refund, live on both pages, read-only for staff, hidden when off, phone to desktop widths (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
