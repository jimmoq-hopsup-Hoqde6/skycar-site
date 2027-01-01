// Built app in a real browser against a synthetic local Supabase: sign-up, reset, technician
// application and staff approval. Not proof of hosted email delivery.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { drawPortrait } from './support/portrait.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const origin = 'http://127.0.0.1:3197';
const people = {
  '11111111-1111-4111-8111-111111111111': { email: 'new@example.test', roles: ['customer'] },
  '22222222-2222-4222-8222-222222222222': { email: 'staff@example.test', roles: ['admin'] },
};
const [applicant, staff] = Object.keys(people);
const sent = []; let links = 0; const passwords = { [staff]: 'staff synthetic password' }; let application = null; const verified = [];
let photo = null; const agreed = {}; const files = new Map(); // One drawn picture stands in for the applicant's photo.
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function session(id, method) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: id, aud: 'authenticated', role: 'authenticated', email: people[id].email, iat: now, exp: now + 3600, amr: [{ method, timestamp: now }] })}`;
  return { access_token: `${body}.${createHmac('sha256', 'test-only').update(body).digest('base64url')}`, refresh_token: id, expires_in: 3600, expires_at: now + 3600, token_type: 'bearer', user: { id, aud: 'authenticated', email: people[id].email, created_at: new Date().toISOString() } };
}
const stub = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks); const url = new URL(req.url, 'http://stub'); const stored = url.pathname.startsWith('/storage/'); const body = raw.length && !(stored && req.method === 'POST') ? JSON.parse(raw) : null; const reply = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const bearer = req.headers.authorization?.split(' ')[1]?.split('.')[1];
  const actor = bearer ? JSON.parse(Buffer.from(bearer, 'base64url')).sub : null;
  if (url.pathname === '/rest/v1/rpc/account_email_take') { assert.match(body.p_recipient, /^[0-9a-f]{64}$/); return reply('ok'); }
  if (url.pathname === '/auth/v1/admin/generate_link') return reply({ id: applicant, email: body.email, email_confirmed_at: verified.length ? new Date().toISOString() : null, hashed_token: `synthetic_token_number_${++links}`, verification_type: body.type, action_link: '', email_otp: '', redirect_to: '' });
  if (url.pathname === '/resend/emails') { sent.push({ email: body.to[0], subject: body.subject, link: body.text.match(/http\S+/)[0] }); return reply({ id: `email_${sent.length}` }); }
  if (url.pathname === '/auth/v1/verify') {
    if (verified.includes(body.token_hash)) return reply({ code: 403, error_code: 'otp_expired', msg: 'private provider detail' }, 403);
    verified.push(body.token_hash); return reply(session(applicant, 'otp'));
  }
  if (url.pathname === '/auth/v1/token') { const id = Object.keys(people).find(key => people[key].email === body.email); return passwords[id] === body.password ? reply(session(id, 'password')) : reply({ error_code: 'invalid_credentials', msg: 'x' }, 400); }
  if (url.pathname === '/auth/v1/user') { if (req.method === 'PUT') passwords[actor] = body.password; return reply(session(actor, 'otp').user); }
  if (url.pathname === '/auth/v1/logout') { res.writeHead(204); return res.end(); }
  if (url.pathname === '/rest/v1/user_roles') return reply(people[url.searchParams.get('user_id').slice(3)].roles.map(role => ({ user_id: url.searchParams.get('user_id').slice(3), role })));
  if (stored) {
    if (req.method === 'POST') { files.set(url.pathname.split('/').pop(), raw); return reply({ Key: 'x', Id: 'x' }); }
    if (req.method === 'DELETE') { for (const path of body.prefixes) files.delete(path.split('/').pop()); return reply([]); }
    const file = files.get(url.pathname.split('/').pop()); res.writeHead(file ? 200 : 404, { 'content-type': 'image/jpeg' }); return res.end(file);
  }
  if (url.pathname === '/rest/v1/rpc/care_technician_photo_save') { const remove = photo; photo = body.p_id; if (application) application = { ...application, photo_id: photo }; return reply({ remove }); }
  if (url.pathname === '/rest/v1/rpc/care_technician_photo_state') return reply({ latest: photo ? { id: photo, status: 'pending', note: null } : null, live: null, required: false });
  if (url.pathname === '/rest/v1/rpc/care_technician_photo_owner') return reply(body.p_id === photo ? applicant : null);
  if (url.pathname === '/rest/v1/rpc/care_technician_photo_queue') return reply([]);
  if (url.pathname === '/rest/v1/rpc/care_technician_rules_agree') { assert.match(body.p_wording, /We don’t tolerate inappropriate behaviour/); agreed[body.p_actor] = body.p_version; return reply({ agreed_at: new Date().toISOString() }); }
  if (url.pathname === '/rest/v1/care_technician_applications') return reply(application ? [application] : []);
  if (/care_submit_(technician|contractor)_application$/.test(url.pathname)) { application = { ...body.p_payload, applicant_kind: url.pathname.includes('contractor') ? 'contractor' : 'business', id: '33333333-3333-4333-8333-333333333333', email: people[body.p_actor].email, photo_id: photo, status: 'pending', revision: (application?.revision ?? 0) + 1, submitted_at: new Date().toISOString(), decision_note: null }; return reply({ status: 'pending' }); }
  if (url.pathname === '/rest/v1/rpc/care_list_technician_applications') { assert.equal(body.p_actor, staff); return reply(application ? [application] : []); }
  if (url.pathname === '/rest/v1/rpc/care_decide_technician_application') { assert.equal(body.p_revision, application.revision); application = { ...application, status: body.p_decision, decision_note: body.p_note }; if (body.p_decision === 'approved') people[applicant].roles = ['technician']; return reply({ status: body.p_decision }); }
  return reply({ message: `Unexpected ${req.url}` }, 500);
});
stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
const start = (port, accounts, contractors = 'false') => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore',
  env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_ACCOUNTS: accounts, FEATURE_CONTRACTORS: contractors, NODE_OPTIONS: `--require ${new URL('./support/resend-stub.cjs', import.meta.url).pathname}`, TEST_RESEND_URL: `http://127.0.0.1:${stub.address().port}`, RESEND_API_KEY: 're_synthetic_only', NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${stub.address().port}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: `sb_secret_${'x'.repeat(24)}` } });
const servers = [start(3197, 'true'), start(3198, 'false'), start(3199, 'true', 'true')];
let browser;
try {
  for (const base of [origin, 'http://127.0.0.1:3198', 'http://127.0.0.1:3199']) {
    let ready = false; for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(base)).ok; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } } assert.ok(ready, 'server started');
  }
  // Switched off: no links, closed pages, and the API refuses.
  assert.doesNotMatch(await (await fetch('http://127.0.0.1:3198/auth/sign-in')).text(), /href="\/auth\/sign-up/);
  assert.match(await (await fetch('http://127.0.0.1:3198/auth/sign-up')).text(), /Not open just yet/);
  assert.equal((await fetch('http://127.0.0.1:3198/api/v1/auth/sign-up', { method: 'POST', headers: { origin: 'http://127.0.0.1:3198', 'content-type': 'application/json' }, body: '{"email":"a@example.test"}' })).status, 403);
  assert.equal(sent.length, 0);

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const open = async () => { const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); return page; };
  const errors = []; const page = await open();
  await mkdir('.garage-qa', { recursive: true });
  const shot = async (target, name) => { assert.ok(await target.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no sideways scroll`); await target.screenshot({ path: `.garage-qa/accounts-${name}.png`, fullPage: true }); };

  // A technician starts signed out, signs up, and lands back on the application.
  await page.goto(`${origin}/technician/apply`);
  await page.getByText(/need the Skycar membership to keep receiving jobs\. It’s \$99 a month/).waitFor(); await page.getByRole('heading', { name: 'Every payment goes through Skycar' }).waitFor(); await shot(page, 'join');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Email').fill('New@Example.test'); for (const path of ['/terms', '/privacy']) assert.equal(await page.locator(`.auth-form a[href="${path}"]`).count(), 1); await shot(page, 'sign-up');
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  assert.deepEqual([sent[0].email, sent[0].subject], ['new@example.test', 'Finish creating your Skycar account']);
  const link = sent[0].link;
  assert.ok(link.startsWith(`${origin}/auth/confirm?flow=signup&next=`));
  await page.goto(link); assert.equal(verified.length, 0, 'opening the page alone does not use the link');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password').fill('correct horse battery'); await shot(page, 'choose-password');
  await page.getByRole('button', { name: 'Save password and continue' }).click();
  await page.waitForURL(`${origin}/technician/apply`); assert.equal(passwords[applicant], 'correct horse battery');

  assert.equal(await page.getByText(/contractor/i).count(), 0, 'the second way to join is switched off');
  await page.getByRole('button', { name: 'Send application' }).click();
  await page.getByText('Check your ABN. It has 11 digits.').waitFor(); assert.equal(application, null);
  for (const [label, value] of [['Your full name', 'Sam Example'], ['Phone', '0400 000 000'], ['Business name', 'Example Repairs'], ['ABN', '51 824 753 556'], ['What you do', 'Mobile bumper and scratch repair'], ['Postcodes you’ll travel to', '5000, 5006'], ['Insurance company', 'Example Insurance'], ['Policy number', 'PL-1'], ['Insured until', '2099-12-31']]) await page.getByLabel(label).fill(value);
  await page.getByText('Add a clear photo of yourself.').waitFor();
  await page.getByRole('button', { name: 'Send application' }).click(); assert.equal(application, null, 'no application without a photo');
  await page.getByLabel('Scratch and dent repair').check(); await page.getByRole('button', { name: 'Send application' }).click(); assert.equal(application, null, 'only the photo is missing');
  const drawn = await drawPortrait(browser);
  await page.getByLabel('Add your photo').setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: drawn }); await page.getByAltText('Your new photo').waitFor();
  await page.getByText('Tick the box to agree to Skycar’s rules.').waitFor(); await page.getByRole('button', { name: 'Send application' }).click(); assert.equal(application, null, 'no application without agreeing');
  await page.getByLabel(/I’ve read Skycar’s rules/).check();
  assert.equal(await page.locator('.application-error').count(), 0, 'corrected fields clear their messages'); await shot(page, 'apply');
  await page.getByRole('button', { name: 'Send application' }).click();
  await page.getByRole('heading', { name: 'We’re reviewing your application' }).waitFor(); await shot(page, 'pending');
  assert.equal(files.size, 1); assert.ok([...files.values()][0].length < 900_000); assert.equal(application.photo_id, photo);

  // The applicant cannot open the staff page; staff approve.
  await page.goto(`${origin}/operations/technicians`); await page.getByRole('link', { name: 'Sign in with a Skycar staff account' }).waitFor();
  assert.equal(await page.getByText('Example Repairs').count(), 0);
  const desk = await open();
  await desk.goto(`${origin}/auth/sign-in?next=%2Foperations%2Ftechnicians`); await shot(desk, 'sign-in');
  await desk.getByLabel('Email').fill('staff@example.test'); await desk.getByLabel('Password').fill(passwords[staff]); await desk.getByRole('button', { name: 'Sign in securely' }).click();
  await desk.getByRole('heading', { name: 'Example Repairs' }).waitFor();
  const face = desk.getByAltText('Photo from Sam Example'); await face.waitFor(); await desk.waitForFunction(() => document.querySelector('.profile-photo-check img')?.naturalWidth === 800, null, { timeout: 5000 }); await shot(desk, 'review');
  await desk.getByRole('button', { name: 'Approve technician' }).click(); assert.equal(application.status, 'pending', 'the checks must be ticked first');
  await desk.getByLabel(/matches the photo ID they showed me/).check(); await desk.getByRole('button', { name: 'Approve technician' }).click();
  await desk.getByText('Example Repairs is approved and can now be invited to jobs.').waitFor();
  await page.goto(`${origin}/technician/apply`); await page.getByRole('heading', { name: 'You’re approved' }).waitFor();

  // Forgotten password, and a used link explains itself.
  await desk.goto(`${origin}/auth/forgot-password`); await desk.getByLabel('Email').fill('new@example.test'); await desk.getByRole('button', { name: 'Email me a reset link' }).click();
  await desk.getByRole('heading', { name: 'Check your email' }).waitFor(); for (let i = 0; i < 100 && sent.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(sent[1].subject, 'Reset your Skycar password');
  await desk.goto(link); await desk.getByRole('button', { name: 'Continue' }).click();
  await desk.getByText('This link has expired or was already used. Request a new one.').waitFor(); await shot(desk, 'used-link');
  await desk.goto(sent[1].link); await desk.getByRole('button', { name: 'Continue' }).click();
  await desk.getByLabel('New password').fill('a different long password'); await desk.getByRole('button', { name: 'Save password and continue' }).click();
  await desk.waitForURL(`${origin}/technician/jobs`); assert.equal(passwords[applicant], 'a different long password');
  // An ordinary password sign-in can't change the password.
  await desk.goto(`${origin}/auth/sign-in`); await desk.getByLabel('Email').fill('new@example.test'); await desk.getByLabel('Password').fill('a different long password'); await desk.getByRole('button', { name: 'Sign in securely' }).click(); await desk.waitForURL(`${origin}/technician/jobs`);
  await desk.goto(`${origin}/auth/update-password`); await desk.getByLabel('New password').fill('stolen browser change'); await desk.getByRole('button', { name: 'Save password and continue' }).click();
  await desk.getByText('Open a fresh link from your email before choosing a password.').waitFor(); assert.equal(passwords[applicant], 'a different long password');
  // The second way to join, for a sole trader without a business name (D-033). Its own setting opens it.
  const contractorBody = { contact_name: 'Sam Example', phone: '0400 000 000', abn: '51 824 753 556', description: 'Mobile scratch repair', services: ['repair'], postcodes: ['5000'], insurer: 'Example Insurance', insurance_policy_number: 'PL-1', insurance_valid_until: '2099-12-31', applicant_kind: 'contractor', rules_version: agreed[applicant] };
  assert.match(agreed[applicant], /^\d{4}-\d{2}-\d{2}$/);
  application = null; photo = null; files.clear(); people[applicant].roles = ['customer']; passwords[applicant] = 'correct horse battery';
  const both = 'http://127.0.0.1:3199'; const solo = await open();
  await solo.goto(`${both}/technician/apply`); await solo.getByRole('heading', { name: 'Two ways to join' }).waitFor(); await shot(solo, 'two-ways');
  await solo.goto(`${both}/auth/sign-in?next=%2Ftechnician%2Fapply`); await solo.getByLabel('Email').fill('new@example.test'); await solo.getByLabel('Password').fill(passwords[applicant]); await solo.getByRole('button', { name: 'Sign in securely' }).click();
  await solo.getByRole('group', { name: 'How do you work?' }).waitFor(); assert.equal(await solo.getByRole('button', { name: 'Send application' }).count(), 0, 'nothing is chosen for them');
  await solo.getByLabel(/I have a business/).check(); await solo.getByRole('textbox', { name: 'Business name' }).waitFor();
  await solo.getByLabel(/Become a premium Skycar contractor/).check(); assert.equal(await solo.getByRole('textbox', { name: 'Business name' }).count(), 0);
  await solo.getByText('Skycar can’t promise jobs or income.').waitFor();
  for (const [label, value] of [['Your full name', 'Sam Example'], ['Phone', '0400 000 000'], ['ABN, in your own name', '51 824 753 556'], ['What you do', 'Mobile bumper and scratch repair'], ['Postcodes you’ll travel to', '5000, 5006'], ['Insurance company', 'Example Insurance'], ['Policy number', 'PL-1'], ['Insured until', '2099-12-31']]) await solo.getByLabel(label).fill(value);
  await solo.getByLabel('Scratch and dent repair').check(); await solo.getByText('Customers will see you as Sam E.').waitFor();
  await solo.getByLabel('Add your photo').setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: drawn }); await solo.getByAltText('Your new photo').waitFor(); await shot(solo, 'contractor-apply');
  await solo.getByLabel(/I’ve read Skycar’s rules/).check(); await solo.getByRole('button', { name: 'Send application' }).click(); await solo.getByRole('heading', { name: 'We’re reviewing your application' }).waitFor();
  assert.equal(application.applicant_kind, 'contractor'); assert.equal(application.business_name, 'Sam E.'); assert.ok(photo); assert.equal(application.photo_id, photo);
  await solo.getByRole('button', { name: 'Change my details' }).click(); assert.ok(await solo.getByLabel(/Become a premium Skycar contractor/).isChecked());
  const crew = await open();
  await crew.goto(`${both}/auth/sign-in?next=%2Foperations%2Ftechnicians`); await crew.getByLabel('Email').fill('staff@example.test'); await crew.getByLabel('Password').fill(passwords[staff]); await crew.getByRole('button', { name: 'Sign in securely' }).click();
  await crew.getByRole('heading', { name: 'Sam Example' }).waitFor(); await crew.getByText('Premium Skycar contractor, no business name.').waitFor(); await shot(crew, 'contractor-review');
  await crew.getByLabel(/the ABN is active in their own name/).check(); await crew.getByRole('button', { name: 'Approve technician' }).click(); await crew.getByText('Sam Example is approved and can now be invited to jobs.').waitFor();
  // Switched off, the API refuses it too.
  people[applicant].roles = ['customer']; application = null;
  const refused = await solo.evaluate(async body => { const answer = await fetch('/api/v1/technician/application', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return answer.status; }, contractorBody);
  assert.equal(refused, 200, 'open with its setting');
  application = null; await page.goto(`${origin}/auth/sign-in`); await page.getByLabel('Email').fill('new@example.test'); await page.getByLabel('Password').fill(passwords[applicant]); await page.getByRole('button', { name: 'Sign in securely' }).click(); await page.waitForURL(url => !url.pathname.startsWith('/auth/'));
  assert.equal(await page.evaluate(async body => (await fetch('/api/v1/technician/application', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, contractorBody), 403);
  assert.equal(application, null);
  assert.deepEqual(errors, []);
  console.log('PASS: sign-up, emailed link, password, technician application, contractor application, staff approval, reset, used links, switched-off state');
} finally { await browser?.close(); for (const server of servers) server.kill('SIGTERM'); await new Promise(resolve => stub.close(resolve)); }
