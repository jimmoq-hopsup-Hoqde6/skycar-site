// A customer with one bar of signal: the answer is lost, late or cut off, and the page always says what is happening.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3297', shots = process.env.WEAK_SIGNAL_SHOTS;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3297'], { stdio: 'ignore' });
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', quoteId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', account = `guest:${id}`;
const receipt = { id, stage: 'request_received', created_at: new Date().toISOString() };
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    try { ready = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok; } catch {}
    if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  async function phone() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
    const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
    return page;
  }
  const seen = async locator => { await locator.waitFor(); await inView(locator); };
  const inView = locator => locator.evaluate(element => new Promise((resolve, reject) => { const end = Date.now() + 3000; const look = () => { const box = element.getBoundingClientRect(); if (box.top >= 0 && box.bottom <= innerHeight - 90) resolve(); else if (Date.now() > end) reject(new Error(`Out of view: ${element.textContent}`)); else requestAnimationFrame(look); }; look(); }));
  const shot = async (page, name) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name}: no sideways scrolling`);
    if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); }
  };
  async function fill(page) {
    await page.goto(`${origin}/care/request`);
    await page.getByLabel('Your car', { exact: true }).fill('2015 Test Hatch, grey');
    await page.getByLabel('What would you like done?', { exact: true }).fill('Synthetic scratch repair test.');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('Suburb', { exact: true }).fill('Adelaide'); await page.getByLabel('Postcode', { exact: true }).fill('5000');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Synthetic Tester'); await page.getByLabel('Email', { exact: true }).fill('fixture@example.com'); await page.getByLabel('Phone', { exact: true }).fill('0400 000 000');
    await page.getByRole('checkbox').check();
  }
  const send = page => page.getByRole('button', { name: 'Send my request', exact: true }).click();
  const posts = '**/api/v1/care/guest-requests', status = '**/api/v1/care/guest-requests/status?*';

  // 1. The request arrives but its answer never does.
  {
    const page = await phone(); let sent = 0;
    await page.route(posts, () => { sent++; /* no answer, ever */ });
    await page.route(status, route => route.fulfill({ json: { data: receipt } }));
    await fill(page); await send(page);
    await seen(page.getByText('Your connection is slow', { exact: false })); await shot(page, '1-slow');
    await seen(page.getByRole('heading', { name: 'Your request is in.' })); await shot(page, '2-request-is-in');
    assert.equal(sent, 1);
    await page.goto(`${origin}/garage/jobs`);
    await page.getByRole('region', { name: 'Your requests' }).getByRole('link', { name: /2015 Test Hatch, grey/ }).waitFor(); await shot(page, '3-my-jobs');
    const kept = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
    const { 'skycar-requests': savedRequests, ...otherStorage } = kept;
    assert.deepEqual(JSON.parse(savedRequests), [
      { id, vehicle: '2015 Test Hatch, grey', at: Date.parse(receipt.created_at) },
    ], 'the receipt stores only the request number, vehicle and timestamp');
    assert.equal('skycar-sending' in otherStorage, false, 'the temporary request is cleared');
    assert.doesNotMatch(JSON.stringify(otherStorage), /fixture@example|0400|Synthetic/, 'no contact details stay elsewhere on the phone');
    await page.context().close();
  }
  // 2. The connection drops, and the request is sent as soon as it returns.
  {
    const page = await phone(); let sent = 0, dropped = true;
    // Playwright answers its own routes even while the browser is offline, so the routes drop as well.
    await page.route(posts, route => { if (dropped) return route.abort('internetdisconnected'); sent++; return route.fulfill({ status: 201, json: { data: receipt } }); });
    await page.route(status, route => dropped ? route.abort('internetdisconnected') : route.fulfill({ json: { data: null } }));
    await fill(page); await page.context().setOffline(true); await send(page);
    await page.getByText('Your signal is weak.', { exact: false }).waitFor(); await shot(page, '4-dropped');
    dropped = false; await page.context().setOffline(false);
    await seen(page.getByRole('heading', { name: 'Your request is in.' })); assert.equal(sent, 1);
    await page.context().close();
  }
  // 3. The page is closed halfway. Coming back says whether the request got through.
  for (const saved of [true, false]) {
    const page = await phone();
    await page.route(posts, route => route.abort('failed')); await page.route(status, route => route.abort('failed'));
    await fill(page); await send(page); await page.getByRole('button', { name: 'Try now' }).waitFor();
    await page.unroute(status); await page.route(status, route => route.fulfill({ json: { data: saved ? receipt : null } }));
    await page.goto(origin);
    await page.getByRole('heading', { name: 'Checking your request' }).waitFor();
    await page.getByRole('heading', { name: saved ? 'Your request is in' : 'Your last request didn’t reach us' }).waitFor({ timeout: 30000 });
    await shot(page, saved ? '5-came-back-saved' : '6-came-back-missing');
    await page.context().close();
  }
  // 4. The booking page: slow to open, a lost quote choice, a lost checkout and a lost answer after paying.
  {
    const page = await phone(), later = hours => new Date(Date.now() + hours * 3600000).toISOString();
    let state = 'quotes_ready', paid = false, open = 'lost', choices = [], checkouts = 0, confirms = [];
    const quote = { id: quoteId, expert_name: 'Test Repairs', expert_description: 'Synthetic', scope_summary: 'Repaint the bumper corner.', total_price_cents: 54300, currency: 'AUD', status: 'issued', expires_at: later(12), starts_at: later(24), ends_at: later(27) };
    const journey = () => ({ id, kind: 'guest', state, revision: 1, request: { vehicle: '2015 Test Hatch, grey', service: 'repair', description: 'Synthetic scratch', created_at: receipt.created_at }, details: { name: 'Synthetic Tester', phone: '0400 000 000', suburb: 'Adelaide', postcode: '5000' }, quotes: [quote], selected_quote_id: state === 'quotes_ready' ? null : quoteId, appointment: state === 'quotes_ready' ? null : { starts_at: quote.starts_at, ends_at: quote.ends_at }, events: [], photos: [], arrival_photos: [], completion_photos: [], completion_review: { state: null }, payment: paid ? { status: 'held', amount_cents: 54300, held_at: receipt.created_at } : { status: 'not_requested' } });
    const headers = { 'X-Skycar-Account': account };
    await page.route(`**/api/v1/care/journey/${id}`, route => {
      if (route.request().method() === 'POST') {
        choices.push(route.request().headers()['idempotency-key']); state = 'booking_requested';
        return choices.length === 1 ? route.abort('failed') : route.fulfill({ headers, json: { data: { id, state } } });
      }
      return open === 'lost' ? route.abort('failed') : route.fulfill({ headers, json: { data: journey() } });
    });
    await page.route(`**/api/v1/care/journey/${id}/checkout*`, route => {
      if (route.request().method() === 'POST') { checkouts++; return route.abort('failed'); }
      confirms.push(route.request().url());
      if (confirms.length === 1) return route.abort('failed');
      paid = true; return route.fulfill({ headers, json: { data: { status: 'held' } } });
    });
    await page.goto(`${origin}/care/journey/${id}`);
    await page.getByText('Still opening your booking').waitFor(); await shot(page, '7-opening');
    open = 'ok';
    await page.getByRole('button', { name: /^Book / }).click();
    await page.getByLabel('Service street address').fill('1 Test Street');
    await page.getByRole('button', { name: 'Request this appointment' }).click();
    await seen(page.getByText('Still checking your last step')); await shot(page, '8-choice-lost');
    await seen(page.getByText('That went through')); await page.getByRole('heading', { name: 'Your appointment is requested' }).waitFor(); await shot(page, '9-choice-through');
    assert.equal(new Set(choices).size, 1, 'the choice is repeated with one key');
    state = 'scheduled'; await page.goto(`${origin}/care/journey/${id}`);
    await page.getByRole('button', { name: /Pay \$543.00 securely/ }).click();
    await page.getByText('Nothing has been charged.', { exact: false }).waitFor(); await shot(page, '10-pay-lost');
    await page.goto(`${origin}/care/journey/${id}?checkout_session=cs_test_synthetic`);
    await seen(page.getByRole('heading', { name: 'Checking your payment' }));
    await page.getByText('Please don’t pay again.', { exact: false }).waitFor(); await shot(page, '11-payment-checking');
    assert.equal(await page.getByRole('button', { name: /^Pay / }).count(), 0, 'no second payment while the first is unclear');
    assert.ok(page.url().includes('checkout_session'), 'a reload checks the same payment');
    await seen(page.getByRole('heading', { name: 'You’ve paid $543.00' })); await shot(page, '12-paid');
    assert.equal(page.url().includes('checkout_session'), false); assert.ok(checkouts >= 1);
    await page.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS: lost, late and cut-off answers when sending, choosing and paying');
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
