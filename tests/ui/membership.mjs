// Technician membership: the trial, staying, stopping, jobs stopped, and the staff page (mock API).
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
  const trial = { required: true, state: 'trial', started_at: days(-60), trial_until: days(122), price_cents: 9900, results: count(31, 22, 9, 512000) };

  // ---- Technician ----
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account };
  const tech = await open();
  let saved = { ...trial, required: false }, refuse = false;
  const actions = [];
  await tech.route('**/api/v1/technician/membership', route => {
    const request = route.request();
    if (request.method() === 'POST') {
      assert.equal(request.headers()['x-skycar-account'], account);
      const { action } = request.postDataJSON(); actions.push(action);
      if (refuse) { refuse = false; saved = { ...trial, state: 'finished', trial_until: days(-1) }; return route.fulfill({ status: 409, headers, json: { error: { message: 'This membership has changed.', retryable: false } } }); }
      saved = { ...saved, state: action === 'stay' ? (saved.state === 'trial' ? 'staying' : 'member') : saved.state === 'staying' ? 'trial' : 'finished' };
    }
    return route.fulfill({ headers, json: { data: saved } });
  });
  let agreedAt = null; const agreedTo = [];
  await tech.route('**/api/v1/technician/pause', route => route.fulfill({ headers, json: { data: { paused: agreedAt !== null } } }));
  await tech.route('**/api/v1/technician/rules', route => {
    const request = route.request();
    if (request.method() === 'POST') { assert.equal(request.headers()['x-skycar-account'], account); agreedTo.push(request.postDataJSON().version); agreedAt = new Date().toISOString(); }
    return route.fulfill({ headers, json: { data: { agreed_at: agreedAt } } });
  });
  await tech.route('**/api/v1/technician/job-types', route => route.fulfill({ headers, json: { data: { services: ['repair'], job_types: ['paint'] } } }));
  await tech.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { jobs: [], has_more: false,
    profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Panel Care', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' } } } }));

  // While the rule is off nobody is warned or asked to agree to anything.
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('link', { name: 'Membership' }).click();
  await tech.getByRole('heading', { name: 'You focus on the job. We take care of the rest.' }).waitFor();
  await tech.getByText('$5,120', { exact: true }).waitFor();
  await tech.getByText('122 days left').waitFor();
  assert.deepEqual(await tech.locator('.membership-page h2').allTextContents(), ['What we take care of', 'Every payment goes through Skycar', 'What Skycar has brought you', 'Your 6-month trial', 'Good to know']);
  const rule = tech.getByRole('region', { name: 'Every payment goes through Skycar' });
  assert.deepEqual(await rule.getByRole('listitem').allTextContents(), ['Your account will be paused or blocked.', 'Skycar won’t handle any warranty for that work.']);
  await tech.getByText(/you need the membership to keep receiving jobs\. It’s \$99 a month/).waitFor();
  assert.equal(await tech.locator('.membership-page button').count(), 0);
  assert.doesNotMatch(await tech.locator('main').innerText(), /\bfree\b|preferred|shown first/i);
  await fits(tech);
  await tech.screenshot({ path: `${shots}/membership-trial.png`, fullPage: true });
  saved = { ...saved, state: 'finished', trial_until: days(-3) };
  await tech.reload();
  await tech.getByText(/your jobs keep coming and there’s nothing to pay/).waitFor();
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('heading', { name: 'Set your job filters' }).or(tech.getByText('Synthetic Panel Care')).first().waitFor();
  assert.equal(await tech.getByRole('link', { name: 'See my membership' }).count(), 0);

  // On: a warning in the last 60 days, then stay, change their mind, and find out it ended meanwhile.
  saved = { ...trial, trial_until: days(50) };
  await tech.reload();
  await tech.getByRole('heading', { name: /^Your trial ends on/ }).waitFor();
  await fits(tech);
  await tech.getByRole('link', { name: 'See my membership' }).click();
  await tech.getByRole('button', { name: 'Stay for $99 a month' }).waitFor();
  await tech.screenshot({ path: `${shots}/membership-ending.png`, fullPage: true });
  await tech.getByRole('button', { name: 'Stay for $99 a month' }).click();
  await tech.getByRole('button', { name: 'Don’t stay after the trial' }).click();
  refuse = true;
  await tech.getByRole('button', { name: 'Stay for $99 a month' }).click();
  await tech.getByText('This membership has changed.').waitFor();
  assert.equal(await tech.locator('.membership-page h2').first().textContent(), 'New jobs have stopped', 'what to do comes first');
  await fits(tech);
  await tech.screenshot({ path: `${shots}/membership-stopped.png`, fullPage: true });
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('heading', { name: 'New jobs have stopped' }).waitFor();
  await tech.getByRole('link', { name: 'See my membership' }).click();
  await tech.getByRole('button', { name: 'Join for $99 a month' }).click();
  await tech.getByRole('heading', { name: 'Your membership', exact: true }).waitFor();
  await tech.getByText('Stop my membership', { exact: true }).click();
  await tech.getByRole('button', { name: 'Stop today' }).click();
  await tech.getByRole('heading', { name: 'New jobs have stopped' }).waitFor();
  assert.deepEqual(actions, ['stay', 'stop', 'stay', 'stay', 'stop']);

  // A technician who joined before the rules is asked once, and keeps their jobs meanwhile.
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('heading', { name: 'Please agree to our rules' }).waitFor(); await fits(tech);
  await tech.getByRole('link', { name: 'Read and agree' }).click();
  await tech.getByRole('heading', { name: 'We don’t tolerate inappropriate behaviour' }).waitFor();
  await tech.getByRole('button', { name: 'I agree' }).click(); assert.deepEqual(agreedTo, [], 'the box must be ticked first');
  await tech.getByLabel(/I’ve read Skycar’s rules/).check(); await fits(tech);
  await tech.screenshot({ path: `${shots}/rules-agree.png`, fullPage: true });
  await tech.getByRole('button', { name: 'I agree' }).click();
  await tech.getByRole('heading', { name: 'You’ve agreed to these rules' }).waitFor();
  assert.equal(agreedTo.length, 1);
  await tech.getByRole('link', { name: 'Go to my jobs' }).click();
  await tech.getByRole('heading', { name: 'New jobs have stopped' }).waitFor(); await tech.waitForLoadState('networkidle');
  assert.equal(await tech.getByRole('link', { name: 'Read and agree' }).count(), 0);
  await tech.getByRole('heading', { name: 'Your account is paused' }).waitFor();

  // ---- Staff ----
  const staff = await open();
  const row = (n, name, membership) => ({ expert_id: `${n}1111111-1111-4111-8111-111111111111`, business_name: name, ...membership });
  let list = [row(1, 'Synthetic Panel Care', trial), row(2, 'Synthetic Dent Studio', { ...trial, state: 'finished', trial_until: days(-5) })];
  await staff.route('**/api/v1/operations/technician-applications', route => route.fulfill({ json: { data: { applications: [] } } }));
  await staff.route('**/api/v1/operations/memberships', route => route.fulfill({ json: { data: { technicians: list } } }));
  await staff.route('**/api/v1/operations/technician-rules', route => route.fulfill({ json: { data: { technicians: [
    { expert_id: '1', business_name: 'Synthetic Dent Studio', agreed_at: null }, { expert_id: '2', business_name: 'Synthetic Panel Care', agreed_at: days(-1) }] } } }));
  await staff.route('**/api/v1/operations/technician-pauses', route => route.fulfill({ json: { data: { technicians: [{ expert_id: '21111111-1111-4111-8111-111111111111', business_name: 'Synthetic Dent Studio', paused: null, jobs: [], before: [{ at: days(-9), by: 'staff@skycar.test', reason: 'Insurance question.', ended_at: days(-8), ended_by: 'staff@skycar.test' }] }] } } }));
  await staff.goto(`${origin}/operations/technicians`);
  const panel = staff.getByRole('region', { name: 'Technician membership' });
  await panel.getByText(/Not being sent new jobs\./).waitFor();
  const ruled = staff.getByRole('region', { name: 'Technician rules' });
  const pause = staff.getByRole('region', { name: 'Pause a technician' });
  await pause.getByText('Pause this technician').click(); await pause.getByText('No booked jobs are affected.').waitFor();
  await pause.getByText('Earlier pauses').click(); await pause.getByText(/Insurance question\. Undone/).waitFor();
  await ruled.getByText('Hasn’t agreed yet.').waitFor(); await ruled.getByText(/^Agreed on /).waitFor();
  await fits(staff);
  await panel.screenshot({ path: `${shots}/membership-staff.png` });
  list = list.map(item => ({ ...item, required: false }));
  await staff.reload();
  await panel.getByText('This rule is switched off').waitFor();

  assert.deepEqual(errors, []);
  console.log('PASS: technicians see their trial, stay, stop and come back; staff see where everyone stands.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
