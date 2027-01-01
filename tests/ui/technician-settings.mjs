// The technician's Profile page and its settings: new jobs on and off, details, password, payment details, deleting the account (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { settings } from './technician-settings-mock.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3321, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo' } });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready, 'server started');
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account }, errors = [];
  const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
  const fits = async () => { for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scrolling at ${width}`); } };
  const shot = name => page.screenshot({ path: `${shots}/profile-${name}.png`, fullPage: true, style: '.app-dock{position:static!important}' });
  const refuse = (status, message) => ({ status, headers, json: { error: { message, retryable: false } } });

  let mine = settings(), answer = null; const sent = [], accountCalls = []; let accountAnswer = null;
  await page.route(/\/api\/v1\/technician\//, async route => {
    const request = route.request(), path = new URL(request.url()).pathname, body = request.method() === 'POST' ? request.postDataJSON() : null;
    if (path.endsWith('/profile')) {
      if (answer) return route.fulfill(answer);
      if (body) {
        assert.equal(request.headers()['x-skycar-account'], account); sent.push(body);
        if (body.action === 'hide') mine = { ...mine, hidden_since: '2027-01-01T00:00:00Z', stopped_by: ['hidden'] };
        if (body.action === 'show') mine = { ...mine, hidden_since: null, stopped_by: [] };
        if (body.action === 'save') mine = { ...mine, description: body.description, application: { ...mine.application, phone: body.phone } };
        if (body.action === 'send') mine = { ...mine, change: { status: 'pending', submitted_at: '2027-01-01T00:00:00Z', note: null, details: body.details } };
      }
      return route.fulfill({ headers, json: { data: mine } });
    }
    if (path.endsWith('/account')) { assert.equal(request.headers()['x-skycar-account'], account); accountCalls.push(body); return route.fulfill(accountAnswer ?? { headers, json: { data: { changed: true } } }); }
    if (path.endsWith('/goals')) return route.fulfill({ headers, json: { data: { photo: 1, hours: 5, jobs: 14, ratings: 9 } } });
    if (path.endsWith('/jobs')) return route.fulfill({ headers, json: { data: { jobs: [], has_more: false, profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: mine.business_name, description: mine.description, services: ['repair'], postcodes: ['5000', '5006'], insurance_valid_until: '2030-12-31' } } } });
    if (path.endsWith('/payouts')) return route.fulfill({ headers, json: { data: { state: 'ready', gst_registered: true } } });
    if (path.endsWith('/payouts/instant') && body) { sent.push(body); return route.fulfill({ headers, json: { data: { url: 'https://connect.stripe.com/express/synthetic' } } }); }
    if (path.endsWith('/job-types')) return route.fulfill({ headers, json: { data: { services: ['repair'], job_types: ['paint', 'pdr'] } } });
    if (path.endsWith('/travel')) return route.fulfill({ headers, json: { data: { base_postcode: '5000', travel_km: 30, postcodes: 60, in_reach: 15, distances: Array.from({ length: 60 }, (_, n) => n * 2), sharing: false, located_at: null } } });
    if (path.endsWith('/photo')) return route.fulfill({ json: { data: { latest: null, live: null, required: false } } });
    return route.fulfill(refuse(503, 'Not part of this test.'));
  });
  await context.route('https://connect.stripe.com/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Stripe</h1>' }));

  // ---- The button at the bottom opens the page; the job inbox holds only jobs. ----
  await page.goto(`${origin}/technician/jobs`); await page.getByRole('heading', { name: 'No jobs shared yet' }).waitFor(); await page.waitForLoadState('networkidle');
  const dock = page.getByRole('navigation', { name: 'Technician pages' });
  assert.deepEqual(await dock.getByRole('link').allInnerTexts(), ['Jobs', 'Calendar', 'Pay', 'Profile']);
  assert.equal(await page.getByText(/your profile|goals/i).count(), 0); assert.equal(await page.getByText('You’re not getting new jobs').count(), 0);
  assert.equal(await page.getByRole('navigation', { name: 'Technician navigation' }).count(), 0, 'on a phone the bar at the bottom is the only menu');
  await dock.getByRole('link', { name: 'Profile' }).click(); await page.getByRole('heading', { name: 'Synthetic Panel Care' }).waitFor();
  assert.equal(await dock.getByRole('link', { name: 'Profile' }).getAttribute('aria-current'), 'page');
  await page.locator('.goals-card').waitFor();
  const links = await page.locator('.profile-list a').evaluateAll(all => all.map(link => link.getAttribute('href')));
  assert.equal(await page.locator('main').getByRole('link', { name: 'Change filters' }).getAttribute('href'), '/technician/filters');
  assert.deepEqual(links, ['/technician/availability', '/technician/news', '/technician/profile/details', '/technician/payouts', '/technician/membership', '/technician/profile/password', '/auth/sign-out', '/technician/profile/delete']);
  await fits(); await shot('page');

  // ---- New jobs off and on. ----
  const visible = page.getByRole('switch', { name: /Visible for new jobs/ }); assert.ok(await visible.isChecked());
  await visible.click(); await page.getByText('New jobs are off.').waitFor(); assert.equal(await visible.isChecked(), false); await fits(); await shot('hidden');
  await page.goto(`${origin}/technician/jobs`); await page.getByText('You’ve switched new jobs off.').waitFor(); await fits(); await shot('inbox-hidden'); await page.getByRole('link', { name: 'Switch them on' }).click();
  await visible.waitFor(); await page.waitForLoadState('networkidle'); answer = refuse(503, 'Your profile could not be loaded or saved. Please try again.');
  await visible.click(); await page.getByRole('alert').getByText('could not be loaded or saved').waitFor(); assert.equal(await visible.isChecked(), false, 'a failed tap changes nothing');
  answer = null; await visible.click(); await page.getByText('New jobs are on again.').waitFor();
  assert.deepEqual(sent, [{ action: 'hide' }, { action: 'show' }]);

  // ---- Details: some are saved at once, some are checked first. ----
  await page.getByRole('link', { name: /Update my profile/ }).click(); await page.getByRole('heading', { name: 'About you' }).waitFor();
  await page.getByLabel('What customers read about you').fill('Call 0400 000 000 for a better price.'); await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('#description-error').waitFor(); assert.equal(sent.length, 2);
  await page.getByLabel('What customers read about you').fill('Careful paint repairs at your home.'); await page.getByLabel('Your phone number').fill('0411 111 111'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByText('Saved.').waitFor();
  await page.getByText('Change my business or insurance').click(); await page.getByLabel('ABN').fill('123'); await page.getByRole('button', { name: 'Send to Skycar' }).click(); await page.locator('#abn-error').waitFor(); assert.equal(await page.getByLabel('Insurance company').inputValue(), 'Example Insurance', 'nothing typed is lost');
  await page.getByLabel('ABN').fill('51 824 753 556'); await page.getByLabel('Insured until').fill('2031-06-30'); await fits(); await shot('details'); await page.getByRole('button', { name: 'Send to Skycar' }).click();
  await page.getByText('Skycar is checking your change.').waitFor(); await page.getByText('30 June 2031').waitFor(); assert.equal(await page.getByLabel('ABN').isVisible(), false, 'the form closes once it is sent'); assert.equal(sent.at(-1).details.insurance_valid_until, '2031-06-30'); await fits(); await shot('checking');
  mine = { ...mine, change: { ...mine.change, status: 'declined', note: 'Please send us the new certificate.' } };
  await page.goto(`${origin}/technician/profile`); await page.getByText('We couldn’t accept your last change').click(); await page.getByText('Please send us the new certificate.').waitFor(); await page.getByLabel('ABN').waitFor();
  mine = { ...mine, application: null, change: null }; await page.reload(); await page.getByRole('heading', { name: 'About you' }).waitFor(); assert.equal(await page.getByLabel('Your phone number').count(), 0, 'added by Skycar, without an application');
  mine = settings();

  // ---- Payment details are changed at Stripe, never here. ----
  await page.goto(`${origin}/technician/profile`); await page.getByRole('link', { name: /Payment details/ }).click();
  await page.getByText('Bank account and GST').click(); await page.getByRole('button', { name: 'Change my bank details' }).click(); await page.waitForURL('https://connect.stripe.com/**'); assert.deepEqual(sent.at(-1), { open: 'stripe' });

  // ---- Password. ----
  await page.goto(`${origin}/technician/profile/password`); await page.getByLabel('Current password').fill('wrong password'); await page.getByLabel('New password').fill('a brand new password');
  accountAnswer = refuse(403, 'That isn’t your current password.'); await page.getByRole('button', { name: 'Change password' }).click(); await page.getByText('That isn’t your current password.').waitFor();
  assert.equal(await page.getByLabel('New password').inputValue(), 'a brand new password');
  accountAnswer = null; await page.getByLabel('Current password').fill('the old password'); await page.getByRole('button', { name: 'Change password' }).click(); await page.getByText('Your password is changed.').waitFor();
  assert.deepEqual(accountCalls.at(-1), { action: 'password', current: 'the old password', password: 'a brand new password' }); assert.equal(await page.getByLabel('New password').inputValue(), ''); await fits(); await shot('password');

  // ---- Deleting: first what is still open, then the password and the word. ----
  mine = settings({ open: { bookings: 2, unfinished: 0, guarantee_until: '2027-01-08T00:00:00Z', unpaid: 1, reserve_cents: 0 } });
  await page.goto(`${origin}/technician/profile/delete`); await page.getByText('You have 2 jobs booked.').waitFor(); assert.equal(await page.getByRole('button', { name: 'Delete my account' }).count(), 0); await fits(); await shot('delete-open');
  mine = settings(); await page.reload(); await page.getByText('This can’t be undone').waitFor(); await fits(); await shot('delete');
  const calls = accountCalls.length; await page.getByLabel('Your password').fill('a brand new password'); await page.getByLabel('Type DELETE to confirm').fill('yes'); await page.getByRole('button', { name: 'Delete my account' }).click(); assert.equal(accountCalls.length, calls);
  accountAnswer = refuse(409, 'Your account can’t be deleted yet.'); mine = settings({ open: { ...settings().open, bookings: 1 } });
  await page.getByLabel('Type DELETE to confirm').fill('delete'); await page.getByRole('button', { name: 'Delete my account' }).click(); await page.getByText('You have 1 job booked.').waitFor();
  mine = settings(); accountAnswer = { headers, json: { data: { deleted: true } } }; await page.reload(); await page.getByLabel('Your password').fill('a brand new password'); await page.getByLabel('Type DELETE to confirm').fill('DELETE'); await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByRole('heading', { name: 'Your account is deleted' }).waitFor(); assert.deepEqual(accountCalls.at(-1), { action: 'delete', current: 'a brand new password', confirm: 'DELETE' });

  // ---- Signed out: nothing private stays, and signing out is always there. ----
  answer = refuse(401, 'Sign in with your technician account.'); await page.goto(`${origin}/technician/profile`);
  assert.equal(await page.getByRole('link', { name: 'Sign in as a technician' }).getAttribute('href'), '/auth/sign-in?next=%2Ftechnician%2Fprofile'); assert.equal(await page.getByText('Synthetic Panel Care').count(), 0); await page.getByRole('link', { name: 'Sign out' }).first().waitFor();

  // ---- Staff check a change. ----
  const staff = await context.newPage(); staff.on('pageerror', error => errors.push(error.message)); const decided = [];
  const current = { business_name: 'Synthetic Panel Care', contact_name: 'Sam Example', abn: '51824753556', insurer: 'Example Insurance', insurance_policy_number: 'PL-1', insurance_valid_until: '2027-02-01' };
  let changes = [{ id: '11111111-1111-4111-8111-111111111111', submitted_at: '2027-01-01T00:00:00Z', current, details: { ...current, insurance_valid_until: '2028-02-01' } }];
  await staff.route('**/api/v1/operations/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/technician-applications')) return route.fulfill({ json: { data: { applications: [] } } });
    if (!path.endsWith('/technician-changes')) return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test' } } });
    if (route.request().method() === 'POST') { decided.push(route.request().postDataJSON()); changes = []; return route.fulfill({ json: { data: { status: 'approved' } } }); }
    return route.fulfill({ json: { data: { changes } } });
  });
  await staff.goto(`${origin}/operations/technicians`); const change = staff.getByRole('article', { name: 'Change from Synthetic Panel Care' }); await change.getByText('(was 1 February 2027)').waitFor();
  await change.screenshot({ path: `${shots}/profile-staff.png` }); await change.getByRole('checkbox').check(); await change.getByRole('button', { name: 'Approve change' }).click(); await change.waitFor({ state: 'detached' });
  assert.deepEqual(decided, [{ id: '11111111-1111-4111-8111-111111111111', decision: 'approved', checked: true }]);
  assert.deepEqual(errors, []);
  console.log('PASS: Profile button → new jobs off and on → details saved or checked first → bank details at Stripe → new password → deleting only when nothing is open → staff approve a change (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
