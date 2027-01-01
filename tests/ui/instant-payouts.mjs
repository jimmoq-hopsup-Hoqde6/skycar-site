// Instant payouts (D-054): the fee is shown before the tap, a lost connection can't pay twice, and off means hidden (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3254, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const fits = async () => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };
  const offer = (gross_cents, fee_cents, kind) => ({ gross_cents, fee_cents, kind, to: { type: 'card', last4: '4242' } });
  const base = { on: true, fee_percent: 1, top: false, state: 'empty', offer: null, recent: [] };
  let view = { on: false }, lose = true;
  const taps = [];
  await page.route('**/api/v1/technician/payouts', route => route.fulfill({ json: { data: { state: 'ready', gst_registered: true } } }));
  await page.route('**/api/v1/technician/reserve', route => route.fulfill({ headers: { 'X-Skycar-Account': 'x' }, json: { data: { on: false, reserve: { percent: 10, cap_cents: 100000, agreed_at: null, balance_cents: 0, open_jobs: 0, release_from: null, entries: [] } } } }));
  await page.route('**/api/v1/technician/payouts/instant', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { data: view } });
    taps.push(route.request().postDataJSON());
    if (lose) { lose = false; return route.abort(); }
    view = { ...base, recent: [{ id: 'a', amount_cents: 118800, fee_cents: 1200, status: 'sent', at: new Date().toISOString() }] };
    return route.fulfill({ json: { data: { outcome: 'sent', ...view } } });
  });
  const panel = page.getByRole('region', { name: 'Need it now?' });
  const open = async next => { view = next; const answer = page.waitForResponse('**/payouts/instant'); await page.goto(`${origin}/technician/payouts`); await answer; };

  await open({ on: false });
  await page.waitForTimeout(300);
  assert.equal(await panel.count(), 0);

  await open({ ...base, state: 'ready', offer: offer(120000, 1200, 'paid') });
  await panel.getByText('The 1% instant fee is $12.00, so you get $1,188.00.', { exact: false }).waitFor();
  await panel.getByText('debit card ending in 4242', { exact: false }).waitFor();
  await fits();
  await panel.screenshot({ path: `${shots}/instant-paid.png` });
  await panel.getByRole('button', { name: 'Get $1,188.00 now' }).click();
  await panel.getByRole('alert').waitFor();
  await panel.getByRole('button', { name: 'Get $1,188.00 now' }).click();
  await panel.getByText('Done. Your money is on its way', { exact: false }).waitFor();
  assert.equal(taps.length, 2);
  assert.deepEqual(taps[0], taps[1]); // the same id, so Skycar can't send it twice
  assert.deepEqual({ ...taps[0], id: null }, { id: null, gross_cents: 120000, fee_cents: 1200 });
  assert.equal(await panel.getByRole('button').count(), 0);
  await panel.getByText('Your last instant payouts').click();
  await panel.getByText(/\$1,188\.00, fee \$12\.00/).waitFor();
  await panel.screenshot({ path: `${shots}/instant-sent.png` });

  await open({ ...base, top: true, state: 'ready', offer: offer(500000, 0, 'free') });
  await panel.getByText('Your free instant payout this week, for being a top technician.', { exact: false }).waitFor();
  assert.equal(await panel.getByText('you agree that Skycar takes', { exact: false }).count(), 0);
  await panel.getByRole('button', { name: 'Get $5,000.00 now' }).waitFor();
  await panel.screenshot({ path: `${shots}/instant-free.png` });

  await open({ ...base, top: true, state: 'ready', offer: offer(10000, 100, 'paid') });
  await panel.getByText('The next one is ready on Monday.', { exact: false }).waitFor();

  await open({ ...base, state: 'no_destination' });
  await panel.getByRole('button', { name: 'Add a debit card' }).waitFor();
  await fits();

  assert.deepEqual(errors, []);
  console.log('PASS: instant payouts show the fee first, never pay twice, and stay hidden while off.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
