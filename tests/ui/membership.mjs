// Preferred technician membership: ask, wait, keep or stop, and the staff page (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3218, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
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
  const count = (jobs_sent, jobs_quoted, jobs_won, value_cents) => ({ jobs_sent, jobs_quoted, jobs_won, value_cents });
  const base = { state: 'none', requested_at: null, joined_at: null, free_until: null, agreed_price_cents: null, price_cents: 9900, results: count(9, 6, 2, 98000), member_results: null };
  const joined = { ...base, state: 'free', joined_at: days(-60), free_until: days(122), results: count(31, 22, 9, 512000), member_results: count(22, 16, 7, 414000) };

  // ---- Technician ----
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account };
  const tech = await open();
  let saved = base, refuse = false;
  const actions = [];
  await tech.route('**/api/v1/technician/membership', route => {
    const request = route.request();
    if (request.method() === 'POST') {
      assert.equal(request.headers()['x-skycar-account'], account);
      const { action } = request.postDataJSON(); actions.push(action);
      if (refuse) { refuse = false; saved = { ...joined, state: 'ended' }; return route.fulfill({ status: 409, headers, json: { error: { message: 'This membership has changed.', retryable: false } } }); }
      if (action === 'ask') saved = { ...base, state: 'requested', requested_at: days(0) };
      if (action === 'keep') saved = { ...joined, agreed_price_cents: 9900 };
      if (action === 'stop') saved = joined;
    }
    return route.fulfill({ headers, json: { data: saved } });
  });
  await tech.route('**/api/v1/technician/job-types', route => route.fulfill({ headers, json: { data: { services: ['repair'], job_types: ['paint'] } } }));
  await tech.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { jobs: [], has_more: false,
    profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Panel Care', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' } } } }));

  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('link', { name: 'See how it works' }).click();
  await tech.getByRole('heading', { name: 'Your Skycar jobs so far' }).waitFor();
  await tech.getByText('$980', { exact: true }).waitFor();
  const order = await tech.locator('.membership-page h2').allTextContents();
  assert.deepEqual(order, ['What you’d get as a member', 'Try it for 6 months', 'Your Skycar jobs so far', 'Good to know']);
  assert.doesNotMatch(await tech.locator('main').innerText(), /\bfree\b/i);
  await fits(tech);
  await tech.screenshot({ path: `${shots}/membership-join.png`, fullPage: true });
  await tech.getByRole('button', { name: 'Ask for my 6-month trial' }).click();
  await tech.getByRole('heading', { name: 'Waiting for Skycar' }).waitFor();

  saved = joined;
  await tech.reload();
  await tech.getByRole('heading', { name: 'Since you became a member' }).waitFor();
  await tech.getByText('122 days left').waitFor();
  await tech.getByText(/9 of 31 jobs won, worth \$5,120\./).waitFor();
  await fits(tech);
  await tech.screenshot({ path: `${shots}/membership-member.png`, fullPage: true });
  await tech.getByRole('button', { name: 'Stay for $99 a month' }).click();
  await tech.getByRole('button', { name: 'Don’t stay after the trial' }).click();
  refuse = true;
  await tech.getByRole('button', { name: 'Stay for $99 a month' }).click();
  await tech.getByText('This membership has changed.').waitFor();
  await tech.getByRole('heading', { name: 'Your membership has ended' }).waitFor();
  assert.deepEqual(actions, ['ask', 'keep', 'stop', 'keep']);
  saved = { ...joined, state: 'ended', free_until: days(-1) };
  await tech.reload();
  await tech.getByRole('button', { name: 'Ask to join for $99 a month' }).waitFor();
  await tech.getByText(/nothing is charged/).waitFor();

  saved = { ...joined, free_until: days(20) };
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('heading', { name: /^Your membership trial ends on/ }).waitFor();
  await fits(tech);

  // ---- Staff ----
  const staff = await open();
  const row = (n, name, membership) => ({ expert_id: `${n}1111111-1111-4111-8111-111111111111`, business_name: name, ...membership });
  let list = [row(1, 'Synthetic Panel Care', { ...base, state: 'requested', requested_at: days(-1) }), row(2, 'Synthetic Dent Studio', joined),
    row(3, 'Synthetic Wheel Works', { ...joined, state: 'continuing', free_until: days(-5), agreed_price_cents: 9900 }), row(4, 'Synthetic Detailing', base)];
  const decisions = [];
  await staff.route('**/api/v1/operations/technician-applications', route => route.fulfill({ json: { data: { applications: [] } } }));
  await staff.route('**/api/v1/operations/memberships', route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON(); decisions.push(body.decision);
      list = list.map(item => item.expert_id === body.expert_id ? { ...item, ...joined } : item);
      return route.fulfill({ json: { data: { saved: true } } });
    }
    return route.fulfill({ json: { data: { memberships: list } } });
  });
  await staff.goto(`${origin}/operations/technicians`);
  const panel = staff.getByRole('region', { name: 'Preferred technician membership' });
  await panel.getByRole('heading', { name: 'Members (2)' }).waitFor();
  await fits(staff);
  await panel.screenshot({ path: `${shots}/membership-staff.png` });
  await panel.getByRole('button', { name: 'Approve: Synthetic Panel Care' }).click();
  await panel.getByText('Synthetic Panel Care is now a preferred technician.').waitFor();
  await panel.getByRole('heading', { name: 'Members (3)' }).waitFor();
  await panel.getByText('Other technicians (1)').click();
  await panel.getByRole('button', { name: 'Make a member: Synthetic Detailing' }).click();
  await panel.getByRole('heading', { name: 'Members (4)' }).waitFor();
  assert.deepEqual(decisions, ['approve', 'give']);

  assert.deepEqual(errors, []);
  console.log('PASS: technicians ask, keep, stop and come back; staff approve and give memberships.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
