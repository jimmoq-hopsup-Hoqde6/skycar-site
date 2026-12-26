// Gift vouchers: buying, the voucher itself, and the staff page (mock API). Also that the shop is closed by default.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3231, origin = `http://127.0.0.1:${PORT}`, closed = `http://127.0.0.1:${PORT + 1}`, useOnly = `http://127.0.0.1:${PORT + 2}`, shots = '.garage-qa';
const start = (port, env) => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_CARE: 'true', ...env } });
const servers = [start(PORT, { FEATURE_VOUCHERS: 'true', VOUCHER_SALES: 'on' }), start(PORT + 1, { FEATURE_VOUCHERS: 'false', VOUCHER_SALES: 'on' }), start(PORT + 2, { FEATURE_VOUCHERS: 'true', VOUCHER_SALES: '' })];
let browser;
try {
  for (const base of [origin, closed, useOnly]) {
    let ready = false;
    for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(base)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
    assert.ok(ready);
  }
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [];
  const open = async () => { const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); return page; };
  const fits = async page => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };

  // ---- Closed unless switched on. ----
  assert.equal((await fetch(`${closed}/vouchers`)).status, 404);
  // Vouchers can be used while none are sold: the terms cover them, but there is no shop.
  assert.equal((await fetch(`${useOnly}/vouchers`)).status, 404);
  assert.match(await (await fetch(`${useOnly}/terms`)).text(), /Enter its code before you pay/);
  assert.doesNotMatch(await (await fetch(useOnly)).text(), /gift voucher/i);
  for (const path of ['/', '/terms', '/privacy']) {
    assert.ok(!/gift voucher/i.test(await (await fetch(closed + path)).text()), path);
    assert.match(await (await fetch(origin + path)).text(), /gift voucher/i, path);
  }
  const post = base => fetch(`${base}/api/v1/vouchers`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: '{}' });
  assert.equal((await post(closed)).status, 403);
  assert.equal((await post(origin)).status, 400);

  // ---- Buying. ----
  const page = await open();
  await page.goto(`${origin}/vouchers`);
  await page.getByRole('radio', { name: '$250' }).check();
  await page.getByLabel('Who is it for?').fill('Sam');
  await page.getByLabel('Your name').fill('Alex');
  await page.getByLabel('Message (optional)').fill('Happy birthday! Time to fix that bumper.');
  await page.getByLabel('Your email').fill('alex@example.test');
  assert.equal(await page.getByLabel('Their email (optional)').count(), 0, 'not offered while emails are off');
  const preview = page.getByRole('article', { name: 'Voucher preview' });
  await preview.getByText('$250').waitFor(); await preview.getByText('Happy birthday!').waitFor();
  await fits(page);
  await page.screenshot({ path: `${shots}/voucher-buy.png`, fullPage: true });
  await page.getByRole('radio', { name: 'Other' }).check();
  await page.getByLabel('Amount in dollars').fill('75');
  await page.getByRole('button', { name: 'Pay $75' }).waitFor();

  // ---- The voucher, straight after paying and from its private link. ----
  const token = 'a'.repeat(64), code = '23456789ABCD';
  let voucher = { status: 'paid', code, amount_cents: 25000, balance_cents: 25000, expires_at: '2029-12-23T13:30:00.000Z', recipient_name: 'Sam', buyer_name: 'Alex', message: 'Happy birthday! Time to fix that bumper.' };
  let session = { status: 'paid', token };
  await context.route('**/api/v1/vouchers?session=*', route => route.fulfill({ json: { data: session } }));
  await context.route('**/api/v1/vouchers/view', route => {
    assert.equal(route.request().postDataJSON().token, token);
    return route.fulfill({ json: { data: voucher } });
  });
  await page.goto(`${origin}/vouchers/view?checkout_session=cs_test_1`);
  await page.getByRole('heading', { name: 'Your voucher is ready' }).waitFor();
  await page.getByText('SKY-2345-6789-ABCD').waitFor();
  assert.equal(page.url(), `${origin}/vouchers/view#${token}`);
  await fits(page);
  await page.screenshot({ path: `${shots}/voucher-ready.png`, fullPage: true });
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.getByRole('button', { name: 'Print' }).isVisible(), false);
  await page.screenshot({ path: `${shots}/voucher-print.png` });
  await page.emulateMedia({ media: 'screen' });
  for (const [change, text] of [[{ balance_cents: 4000 }, '$40 left to use by 23 December 2029.'], [{ balance_cents: 0 }, 'This voucher has been fully used.'], [{ expires_at: '2026-01-01T00:00:00Z' }, 'This voucher has expired.'], [{ status: 'refunded' }, 'This voucher was refunded, so it can’t be used.']]) {
    const before = voucher; voucher = { ...voucher, ...change };
    await page.reload(); await page.getByText(text).waitFor(); voucher = before;
  }
  session = { status: 'not_paid' };
  await page.goto(`${origin}/vouchers/view?checkout_session=cs_test_2`);
  await page.getByText(/payment wasn’t completed/).waitFor();
  await page.goto(`${origin}/vouchers/view`);
  await page.getByText(/link isn’t complete/).waitFor();

  // ---- Staff. ----
  const staff = await open();
  const row = (n, name, change) => ({ ...voucher, id: `${n}1111111-1111-4111-8111-111111111111`, view_token: String(n).repeat(64), recipient_name: name, buyer_email: 'alex@example.test', recipient_email: null, paid_at: '2026-12-23T01:00:00Z', refundable: true, emails: null, ...change });
  let list = [row(1, 'Sam', {}), row(2, 'Jo', { balance_cents: 5000, refundable: false }), row(3, 'Kim', { emails: 'failed' })];
  const refunds = [];
  await staff.route('**/api/v1/operations/vouchers*', route => {
    const request = route.request();
    if (request.method() === 'POST') { const body = request.postDataJSON(); refunds.push(body); list = list.map(item => item.id === body.id ? { ...item, status: 'refunded', refundable: false } : item); return route.fulfill({ json: { data: { status: 'refunded' } } }); }
    const search = new URL(request.url()).searchParams.get('search');
    return route.fulfill({ json: { data: { vouchers: search ? list.filter(item => item.recipient_name === search) : list } } });
  });
  await staff.goto(`${origin}/operations/vouchers`);
  await staff.getByText('$250 for Jo').waitFor();
  await staff.getByText(/An email didn’t arrive/).waitFor();
  assert.equal(await staff.getByRole('button', { name: /^Refund the voucher/ }).count(), 2);
  await staff.getByRole('button', { name: 'Refund the voucher for Sam' }).click();
  await staff.getByLabel('Reason').fill('Buyer changed their mind');
  await fits(staff);
  await staff.screenshot({ path: `${shots}/voucher-staff.png`, fullPage: true });
  await staff.getByRole('button', { name: 'Refund $250' }).click();
  await staff.getByText('$250 refunded to Alex.').waitFor();
  assert.deepEqual(refunds, [{ id: list[0].id, reason: 'Buyer changed their mind' }]);
  await staff.getByLabel('Name, email or code').fill('Jo');
  await staff.getByRole('button', { name: 'Search' }).click();
  await staff.getByText('$250 for Sam').waitFor({ state: 'detached' });

  // ---- Paying for a booking: the code brings the price down, can come off again, and can cover it all. ----
  const id = '11111111-1111-4111-8111-111111111111', quote = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', credit_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', headers = { 'X-Skycar-Account': `guest:${id}` };
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const priced = cents => ({ total_cents: 42000, card_cents: 42000 - cents, credits: cents ? [{ id: credit_id, kind: 'voucher', label: 'Gift voucher', amount_cents: cents }] : [] });
  let payment = { status: 'not_requested' }, credit = null, on = true, worth = 25000;
  const sent = [];
  const job = await open();
  await job.route(`**/api/v1/care/journey/${id}`, route => route.fulfill({ headers, json: { data: {
    id, kind: 'guest', state: 'scheduled', revision: 3, request: { vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the rear bumper', created_at: at(-48) },
    details: { name: 'Synthetic Friend', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' },
    quotes: [{ id: quote, expert_name: 'Synthetic Panel Care', expert_description: 'Repairs', scope_summary: 'Repair and repaint the bumper corner.', total_price_cents: 42000, currency: 'AUD', status: 'selected', expires_at: at(24), starts_at: at(48), ends_at: at(52) }],
    selected_quote_id: quote, appointment: { starts_at: at(48), ends_at: at(52) }, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment, credit, gift_vouchers: on } } }));
  await job.route(`**/api/v1/care/journey/${id}/voucher`, route => {
    const method = route.request().method(), body = route.request().postDataJSON();
    sent.push([method, body]);
    if (body.code === 'nope') return route.fulfill({ status: 409, headers, json: { error: { message: 'We can’t find that voucher.', retryable: false } } });
    credit = method === 'POST' ? priced(worth) : null;
    return route.fulfill({ headers, json: { data: { saved: true } } });
  });
  await job.route(`**/api/v1/care/journey/${id}/checkout`, route => { payment = { status: 'held', amount_cents: 0, held_at: at(0) }; return route.fulfill({ headers, json: { data: { status: 'held' } } }); });
  await job.goto(`${origin}/care/journey/${id}`);
  const panel = job.getByRole('region', { name: 'Payment' });
  const enter = async value => { await panel.getByText('Have a gift voucher?').click(); await panel.getByLabel('Voucher code').fill(value); await panel.getByRole('button', { name: 'Use this voucher' }).click(); };
  await enter('nope');
  await panel.getByText('We can’t find that voucher.').waitFor();
  await panel.getByLabel('Voucher code').fill('SKY-2345-6789-ABCD');
  await panel.getByRole('button', { name: 'Use this voucher' }).click();
  await panel.getByRole('button', { name: 'Pay $170.00 securely' }).waitFor();
  await fits(job);
  await panel.screenshot({ path: `${shots}/voucher-booking.png` });
  await panel.getByRole('button', { name: 'Take the $250.00 voucher off' }).click();
  await panel.getByRole('button', { name: 'Pay $420.00 securely' }).waitFor();
  worth = 42000;
  await job.reload(); await enter('SKY-2345-6789-ABCD');
  await panel.getByRole('heading', { name: 'Your gift voucher covers it all' }).waitFor();
  await panel.screenshot({ path: `${shots}/voucher-covers.png` });
  await panel.getByRole('button', { name: 'Pay with your voucher' }).click();
  await panel.getByRole('heading', { name: 'Paid with your gift voucher' }).waitFor();
  assert.equal(await panel.getByRole('button').count(), 0);
  assert.deepEqual(sent.map(([method, body]) => [method, ...Object.values(body)]), [['POST', 'nope'], ['POST', 'SKY-2345-6789-ABCD'], ['DELETE', credit_id], ['POST', 'SKY-2345-6789-ABCD']]);
  payment = { status: 'refunded', amount_cents: 0, held_at: at(-1), refunded_at: at(0) };
  await job.reload();
  await panel.getByText('$420.00 went back onto your gift voucher').waitFor();
  on = false; payment = { status: 'not_requested' }; credit = null;
  await job.reload();
  await panel.getByRole('button', { name: 'Pay $420.00 securely' }).waitFor();
  assert.equal(await panel.getByText('Have a gift voucher?').count(), 0);

  assert.deepEqual(errors, []);
  console.log('PASS: gift vouchers are closed by default, bought, shown, printed and refunded by staff.');
} finally { await browser?.close(); servers.forEach(server => server.kill('SIGTERM')); }
