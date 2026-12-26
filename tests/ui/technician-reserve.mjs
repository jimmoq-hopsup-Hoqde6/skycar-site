// Warranty reserve (D-024): the technician agrees on the Payouts page, staff record what is used and paid back (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3248, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [];
  const open = async () => { const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); return page; };
  const fits = async page => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };
  const days = n => new Date(Date.now() + n * 86400000).toISOString();
  const entry = (kind, amount_cents, at, note = null) => ({ kind, amount_cents, at, note });
  const none = { percent: 10, cap_cents: 100000, agreed_at: null, balance_cents: 0, open_jobs: 0, release_from: null, entries: [] };

  // ---- Technician ----
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account };
  const tech = await open();
  let on = false, saved = none;
  const agreed = [];
  await tech.route('**/api/v1/technician/reserve', route => {
    const request = route.request();
    if (request.method() === 'POST') {
      assert.equal(request.headers()['x-skycar-account'], account);
      agreed.push(request.postDataJSON());
      saved = { ...none, agreed_at: days(0) };
    }
    return route.fulfill({ headers, json: { data: { on, reserve: saved } } });
  });
  const panel = tech.getByRole('region', { name: 'Warranty reserve' });
  const loaded = () => tech.waitForResponse('**/api/v1/technician/reserve');

  // Switched off, and nothing kept: nothing about it is shown.
  let answer = loaded();
  await tech.goto(`${origin}/technician/payouts`);
  await answer;
  await tech.waitForTimeout(300);
  assert.equal(await panel.count(), 0);

  on = true;
  await tech.reload();
  await panel.getByText('For a $600 payout, that is $60', { exact: false }).waitFor();
  await panel.getByRole('button', { name: 'Agree to the warranty reserve' }).click();
  assert.deepEqual(agreed, []); // the box must be ticked first
  await fits(tech);
  await panel.screenshot({ path: `${shots}/reserve-agree.png` });
  await panel.getByRole('checkbox').check();
  await panel.getByRole('button', { name: 'Agree to the warranty reserve' }).click();
  await panel.getByText(/^You agreed to this on/).waitFor();
  assert.deepEqual(agreed, [{ agree: true }]);
  assert.equal(await panel.getByRole('button').count(), 0);

  // Switched off again, but Skycar still holds some of their money: it stays visible.
  on = false;
  saved = { ...none, agreed_at: days(-40), balance_cents: 9000, entries: [entry('used', 3000, days(-2), 'Synthetic Dent Studio redid the door'), entry('kept', 6000, days(-10)), entry('kept', 6000, days(-30))] };
  await tech.reload();
  await panel.getByText('What was kept and used').click();
  await panel.getByText(/Used to redo a job, \$30.*Synthetic Dent Studio redid the door/).waitFor();
  await fits(tech);
  await panel.screenshot({ path: `${shots}/reserve-technician.png` });

  // ---- Staff ----
  const staff = await open();
  const id = n => `${n}1111111-1111-4111-8111-111111111111`;
  const job = { id: id('a'), details: 'Paint is peeling on the door', reported_at: days(-3) };
  let list = [
    { ...none, expert_id: id(1), business_name: 'Synthetic Panel Care', agreed_at: days(-90), balance_cents: 60000, open_jobs: 1, release_from: days(700), entries: [entry('kept', 60000, days(-20))], jobs: [job] },
    { ...none, expert_id: id(2), business_name: 'Synthetic Wheel Works', agreed_at: days(-900), balance_cents: 100000, release_from: days(-1), entries: [entry('kept', 100000, days(-800))], jobs: [] },
    { ...none, expert_id: id(3), business_name: 'Synthetic Detailing', jobs: [] }];
  const moves = [];
  let refuse = true;
  await staff.route('**/api/v1/operations/technician-applications', route => route.fulfill({ json: { data: { applications: [] } } }));
  await staff.route('**/api/v1/operations/memberships', route => route.fulfill({ json: { data: { memberships: [] } } }));
  await staff.route('**/api/v1/operations/reserves', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { data: { on: true, reserves: list } } });
    const body = route.request().postDataJSON(); moves.push(body);
    if (refuse) { refuse = false; return route.fulfill({ status: 503, json: { error: { message: 'Please try again.', retryable: true } } }); }
    list = list.map(item => item.expert_id === body.expert_id ? { ...item, balance_cents: item.balance_cents - body.amount_cents, entries: [entry(body.kind, body.amount_cents, days(0), body.note), ...item.entries] } : item);
    return route.fulfill({ json: { data: { saved: true } } });
  });
  await staff.goto(`${origin}/operations/technicians`);
  const reserves = staff.getByRole('region', { name: 'Warranty reserves' });
  await reserves.getByText('Synthetic Panel Care: $600').waitFor();
  await reserves.getByText(/paid in full: Synthetic Detailing\./).waitFor();
  const first = reserves.getByRole('listitem').filter({ hasText: 'Synthetic Panel Care' }).first();
  await first.getByText('Can’t go back yet. Jobs not finished or with an open problem: 1.').waitFor();
  assert.equal(await first.getByText('Record money paid back').count(), 0);
  await first.getByText('Record a job someone else redid').click();
  await first.getByLabel('Reported job').selectOption(job.id);
  await first.getByLabel('Amount in dollars').fill('700');
  await first.getByLabel('Who redid it, shown to this technician').fill('Synthetic Dent Studio redid the door');
  await first.getByRole('button', { name: 'Save' }).click();
  await first.getByText('Enter an amount up to $600').waitFor();
  assert.deepEqual(moves, []);
  await first.getByLabel('Amount in dollars').fill('450.50');
  await fits(staff);
  await reserves.screenshot({ path: `${shots}/reserve-staff.png` });
  await first.getByRole('button', { name: 'Save' }).click();
  await reserves.getByText('Please try again.').waitFor();
  await first.getByRole('button', { name: 'Save' }).click();
  await reserves.getByText('used from Synthetic Panel Care’s reserve.', { exact: false }).waitFor();
  await reserves.getByText('Synthetic Panel Care: $149.50').waitFor();
  assert.equal(moves.length, 2);
  assert.deepEqual(moves[0], moves[1]); // the retry carries the same id, so it can't be recorded twice
  assert.deepEqual({ ...moves[1], id: null }, { id: null, expert_id: id(1), kind: 'used', amount_cents: 45050, journey_id: job.id, note: 'Synthetic Dent Studio redid the door' });

  const second = reserves.getByRole('listitem').filter({ hasText: 'Synthetic Wheel Works' }).first();
  await second.getByText('Record money paid back').click();
  await second.getByLabel('Amount in dollars').fill('1,000');
  await second.getByLabel('How it was paid, shown to this technician').fill('Bank transfer');
  await second.getByRole('button', { name: 'Save' }).click();
  await reserves.getByText('Synthetic Wheel Works: $0').waitFor();
  assert.deepEqual({ ...moves[2], id: null }, { id: null, expert_id: id(2), kind: 'released', amount_cents: 100000, journey_id: null, note: 'Bank transfer' });

  assert.deepEqual(errors, []);
  console.log('PASS: technicians agree to the warranty reserve and see it; staff record what is used and paid back.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
