// Technician photos and the Skycar ID card (D-032): the built app against a synthetic local Supabase. All details are made up.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { mockSettings } from './technician-settings-mock.mjs';
import { drawPortrait } from './support/portrait.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3253, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const customer = '11111111-1111-4111-8111-111111111111', id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', car = '22222222-2222-4222-8222-222222222222';
const technician = '33333333-3333-4333-8333-333333333333', expert = '9f3a21c7-3333-4333-8333-333333333333', photo = '44444444-4444-4444-8444-444444444444', quoteId = '55555555-5555-4555-8555-555555555555';
let picture, stage = 'quotes_ready', paid = false; const asked = [];
const day = n => new Date(Date.now() + n * 86400000).toISOString();
const card = { user_id: technician, photo, expert_id: expert, business_name: 'Example Mobile Repairs', name: 'Sam Example', contractor: false, abn: '51824753556', insurer: 'Example Insurance', insured_until: '2027-09-30', insured: true, verified: true };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const seconds = Math.floor(Date.now() / 1000), user = { id: customer, aud: 'authenticated', email: 'customer@example.test', created_at: day(-9) };
const session = { access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: customer, aud: 'authenticated', role: 'authenticated', exp: seconds + 3600 })}.c3ludGhldGlj`, refresh_token: 'x', expires_in: 3600, expires_at: seconds + 3600, token_type: 'bearer', user };
const stub = createServer(async (req, res) => {
  for await (const chunk of req) void chunk;
  const path = new URL(req.url, 'http://stub').pathname, one = req.headers.accept?.includes('pgrst.object');
  const reply = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (path === '/auth/v1/user') return reply(user);
  if (path.startsWith('/storage/')) {
    if (path.endsWith(`/technician-photos/${technician}/${photo}.jpg`)) { asked.push(path); res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(picture); }
    return reply({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 404);
  }
  const quote = { id: quoteId, expert_id: expert, expert_name: 'Example Mobile Repairs', expert_description: 'Synthetic', scope_summary: 'Sand, fill and repaint the bumper scratch.', total_price_cents: 48000, currency: 'AUD', status: stage === 'quotes_ready' ? 'issued' : 'selected', expires_at: day(1), starts_at: day(2), ends_at: day(2.1), created_at: day(-1) };
  const rows = {
    user_roles: [{ user_id: customer, role: 'customer' }],
    care_requests: [{ id, customer_id: customer, vehicle_id: car, service: 'repair', description: 'Scratch on the rear bumper', preferred_window: 'flexible', created_at: day(-1) }],
    vehicles: [{ make: 'Mazda', model: '3', year: 2020, owner_id: customer }],
    care_journeys: [{ state: stage, customer_details: { name: 'Test Customer', phone: '0400 000 000', suburb: 'Adelaide', postcode: '5000', address: '1 Example Street' }, selected_quote_id: stage === 'quotes_ready' ? null : quoteId, starts_at: stage === 'quotes_ready' ? null : day(2), ends_at: stage === 'quotes_ready' ? null : day(2.1), completion_review_state: null, completion_issue_details: null, revision: 1, updated_at: day(0) }],
    care_reviewed_quotes: [quote],
  };
  const table = path.replace('/rest/v1/', '');
  if (table === 'rpc/care_booked_technician_card') return reply(stage === 'scheduled' && paid ? card : null);
  if (table === 'rpc/care_technician_profiles') return reply({ [expert]: { rating_average: 4.9, rating_count: 23, jobs_completed: 31, next_available: null } });
  if (table === 'rpc/care_payment_summary') return reply(stage === 'scheduled' ? [{ status: paid ? 'held' : 'awaiting_payment', amount_cents: 48000, held_at: paid ? day(0) : null, partial_refunded_cents: null }] : []);
  if (table.startsWith('rpc/')) return reply(null);
  const found = rows[table] ?? [];
  return one ? (found.length ? reply(found[0]) : reply({ code: 'PGRST116', message: '0 rows', details: 'The result contains 0 rows' }, 406)) : reply(found);
});
stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore',
  env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_CARE: 'true', NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${stub.address().port}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: `sb_secret_${'x'.repeat(24)}` } });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  picture = await drawPortrait(browser);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addCookies([{ name: 'sb-127-auth-token', value: `base64-${encode(session)}`, url: origin }]);
  const errors = []; const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
  const api = `${origin}/api/v1/care/journey/${id}`;
  const fits = async () => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `width ${width}`); } };

  // While comparing quotes, and after booking but before paying: no photo, name or ID card, on the page or in its data.
  for (const [now, title] of [['quotes_ready', 'Your quote is ready'], ['scheduled', 'Last step: pay to secure your booking']]) {
    stage = now;
    await page.goto(`${origin}/care/journey/${id}`); await page.getByRole('heading', { name: title }).waitFor();
    assert.equal(await page.locator('.id-card-panel').count(), 0);
    const response = await context.request.get(api); assert.equal(response.status(), 200);
    assert.doesNotMatch(await response.text(), new RegExp(`${photo}|technician_card|Sam Example|51824753556|technician-photo`));
    assert.equal((await context.request.get(`${api}/technician-photo`)).status(), 404);
  }
  assert.deepEqual(asked, []);

  // Paid: the card opens, with the photo and the checked details.
  paid = true;
  await page.reload();
  const panel = page.getByRole('region', { name: 'Your technician', exact: true });
  await panel.getByText('Sam Example').first().waitFor();
  assert.equal(await panel.getByText('Verified technician').isVisible(), false, 'closed until the customer opens it');
  await panel.getByText('Verified Skycar ID card').first().click();
  const open = page.getByRole('article', { name: 'Verified Skycar ID card' });
  for (const text of ['Verified technician', 'Example Mobile Repairs', '51 824 753 556', 'SKY-9F3A-21C7', 'Current until 30 Sept 2027', '31 jobs completed']) await open.getByText(text, { exact: false }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.id-card-panel img')].every(image => image.naturalWidth > 0));
  assert.equal(await open.locator('img').count(), 1);
  await fits();
  await page.addStyleTag({ content: '.app-dock{display:none}' }); // it would cover part of the picture
  await panel.screenshot({ path: `${shots}/id-card.png` });
  const received = await (await context.request.get(api)).json();
  assert.equal(received.data.technician_card.user_id, undefined, 'the technician’s account id stays private');
  assert.equal((await fetch(`${api}/technician-photo`)).status, 401, 'nobody else can open the photo');

  // Insurance ran out: no "verified" anywhere, even if the server said so.
  card.insured = false;
  await page.reload(); await panel.getByText('Skycar ID card', { exact: true }).click();
  await panel.getByText('Not current').waitFor();
  assert.equal(await panel.getByText(/verified (technician|skycar)/i).count(), 0);

  // A technician without a photo is told why there are no jobs, sends one, and later hears it was declined.
  const tech = await context.newPage(); tech.on('pageerror', error => errors.push(error.message));
  let state = { latest: null, live: null, required: true }; const sent = [];
  await tech.route('**/api/v1/technician/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/technician/jobs')) return route.fulfill({ headers: { 'X-Skycar-Account': technician }, json: { data: { profile: { expert_id: expert, business_name: 'Example Mobile Repairs', description: 'Synthetic repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2027-09-30' }, jobs: [], has_more: false } } });
    if (url.pathname.endsWith('/technician/photo')) {
      if (route.request().method() === 'POST') { sent.push(route.request().headers()['content-type']); state = { ...state, latest: { id: photo, status: 'pending', note: null } }; }
      return route.fulfill({ json: { data: state } });
    }
    if (url.pathname.includes('/technician/photo/')) return route.fulfill({ contentType: 'image/jpeg', body: picture });
    return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test' } } });
  });
  await mockSettings(tech, technician);
  await tech.goto(`${origin}/technician/profile/details`);
  const box = tech.locator('section', { has: tech.locator('#profile-photo-title') });
  await box.getByRole('heading', { name: 'Add your photo to get jobs' }).waitFor();
  await box.getByLabel('Add your photo', { exact: true }).setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: picture });
  await box.getByAltText('Your new photo').waitFor();
  await box.screenshot({ path: `${shots}/photo-technician.png` });
  await box.getByRole('button', { name: 'Send photo to Skycar' }).click();
  await box.getByRole('heading', { name: 'We’re checking your photo' }).waitFor();
  assert.deepEqual(sent, ['image/jpeg']);
  state = { latest: { id: photo, status: 'declined', note: 'Please take off the sunglasses.' }, live: null, required: true };
  await tech.reload(); await box.getByText('Please take off the sunglasses.').waitFor();
  assert.ok(await box.getByText('Add your photo', { exact: true }).isVisible());

  // Staff check a new photo beside the current one.
  const desk = await context.newPage(); desk.on('pageerror', error => errors.push(error.message));
  let photos = [{ id: photo, business_name: 'Example Mobile Repairs', submitted_at: day(0), live: '66666666-6666-4666-8666-666666666666' }]; const decided = [];
  await desk.route('**/api/v1/technician/photo/*', route => route.fulfill({ contentType: 'image/jpeg', body: picture }));
  await desk.route('**/api/v1/operations/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/technician-applications')) return route.fulfill({ json: { data: { applications: [] } } });
    if (!path.endsWith('/technician-photos')) return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test' } } });
    if (route.request().method() === 'POST') { decided.push(route.request().postDataJSON()); photos = []; }
    return route.fulfill({ json: { data: { photos } } });
  });
  await desk.goto(`${origin}/operations/technicians`);
  const review = desk.getByRole('article', { name: 'Photo from Example Mobile Repairs' });
  await review.screenshot({ path: `${shots}/photo-staff.png` });
  await review.getByRole('button', { name: 'Approve photo' }).click(); assert.deepEqual(decided, [], 'the check must be ticked first');
  await review.getByRole('checkbox').check(); await review.getByRole('button', { name: 'Approve photo' }).click();
  await review.waitFor({ state: 'detached' });
  assert.deepEqual(decided, [{ id: photo, decision: 'approved', same_person: true }]);
  assert.deepEqual(errors, []);
  console.log('PASS: photo needed for jobs, staff check, hidden while comparing quotes, ID card once booked and paid');
} finally { await browser?.close(); server.kill('SIGTERM'); stub.closeAllConnections(); await new Promise(resolve => stub.close(resolve)); }
