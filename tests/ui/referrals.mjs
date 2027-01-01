// Referral rewards: get and share a code, the friend's link, and the code next to the payment (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const shots = '.garage-qa', servers = [];
const serve = async (port, env) => {
  const origin = `http://127.0.0.1:${port}`;
  servers.push(spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, ...env } }));
  for (let i = 0; i < 300; i++) { try { if ((await fetch(origin)).ok) return origin; } catch { /* starting */ } await new Promise(done => setTimeout(done, 100)); }
  throw new Error('Fixture server was not ready');
};
let browser;
try {
  const [origin, off] = await Promise.all([serve(3221, { CUSTOMER_REWARD: 'on' }), serve(3222, { CUSTOMER_REWARD: '', REFERRALS: 'on' })]);
  await mkdir(shots, { recursive: true });

  // ---- Switched off: no page, and a friend's link just opens Skycar. ----
  assert.equal((await fetch(`${off}/garage/invite`)).status, 404);
  assert.equal(new URL((await fetch(`${off}/invite/ABCD2345`)).url).pathname, '/');
  assert.equal(new URL((await fetch(`${origin}/invite/not-a-code`)).url).pathname, '/');

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [];
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const fits = async () => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };

  // ---- The customer: sign in, get a code, share it, see which friends count. ----
  let referrals = { code: null, friends_waiting: 0, friends_counted: 0, rewards: [] }, signedIn = false;
  await page.route('**/api/v1/care/referrals', route => {
    if (!signedIn) return route.fulfill({ status: 401, json: { error: { message: 'Sign in to continue.', retryable: false } } });
    if (route.request().method() === 'POST') referrals = { ...referrals, code: 'ABCD2345' };
    return route.fulfill({ json: { data: referrals } });
  });
  await page.goto(`${origin}/garage/invite`);
  assert.equal(await page.getByRole('link', { name: 'Sign in' }).getAttribute('href'), '/auth/sign-in?next=%2Fgarage%2Finvite');
  signedIn = true;
  await page.reload();
  await page.getByText('No points yet.').waitFor();
  await page.getByRole('heading', { name: 'Invite a friend, get 250 points' }).waitFor();
  await page.getByRole('button', { name: 'Get my code' }).click();
  await page.getByText('ABCD-2345', { exact: true }).waitFor();
  await page.evaluate(() => { Object.defineProperty(navigator, 'share', { value: data => { window.shared = data; return Promise.resolve(); }, configurable: true }); });
  await page.getByRole('button', { name: 'Share with a friend' }).click();
  assert.equal(await page.evaluate(() => window.shared.url), `${origin}/invite/ABCD2345`);
  assert.equal(await page.evaluate(() => window.shared.text), 'Skycar repairs scratches and dents, or cleans your car, at your place.', 'the friend is promised nothing');
  const reward = (state, expires_at = '2027-12-01T00:00:00Z') => ({ state, amount_cents: 2500, expires_at });
  referrals = { ...referrals, friends_waiting: 1, friends_counted: 2, rewards: [reward('ready'), reward('used'), reward('cancelled')] };
  await page.reload();
  await page.getByRole('heading', { name: 'You still have $25 to use' }).waitFor(); await page.getByText('500 points').waitFor();
  await page.getByText('1 friend has booked.').waitFor();
  await fits();
  await page.screenshot({ path: `${shots}/referral-invite.png`, fullPage: true });

  // ---- The friend: the link explains it and remembers the code. ----
  await page.goto(`${origin}/invite/abcd-2345`);
  await page.getByRole('heading', { name: 'Your friend thinks you’ll like Skycar' }).waitFor();
  await fits();
  await page.screenshot({ path: `${shots}/referral-friend.png`, fullPage: true });
  await page.waitForFunction(() => localStorage.getItem('skycar-friend-code') === 'ABCD2345');

  // ---- Their booking: the code is filled in, and the price stays the same. ----
  const id = '11111111-1111-4111-8111-111111111111', headers = { 'X-Skycar-Account': `guest:${id}` }, quote = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const discounted = { total_cents: 42000, card_cents: 40000, credits: [{ id: quote, kind: 'referral_friend', amount_cents: 2000 }] };
  let payment = { status: 'not_requested' }, credit = { total_cents: 42000, card_cents: 42000, credits: [] }, state = 'scheduled', refuse = true, staff_view = false, points;
  const codes = [];
  await page.route(`**/api/v1/care/journey/${id}`, route => route.fulfill({ headers, json: { data: {
    id, kind: 'guest', state, revision: 3, request: { vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the rear bumper', created_at: at(-48) },
    details: { name: 'Synthetic Friend', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' },
    quotes: [{ id: quote, expert_name: 'Synthetic Panel Care', expert_description: 'Repairs', scope_summary: 'Repair and repaint the bumper corner.', total_price_cents: 42000, currency: 'AUD', status: 'selected', expires_at: at(24), starts_at: at(48), ends_at: at(52) }],
    selected_quote_id: quote, appointment: { starts_at: at(48), ends_at: at(52) }, events: [], photos: [], completion_photos: [],
    completion_review: { state: state === 'completed' ? 'confirmed' : null }, payment, credit, points, friend_codes: true, ...(staff_view ? { staff_view } : {}) } } }));
  await page.route(`**/api/v1/care/journey/${id}/friend-code`, route => {
    codes.push(route.request().postDataJSON().code);
    if (refuse) { refuse = false; return route.fulfill({ status: 409, headers, json: { error: { message: 'Friend codes are for a first Skycar job, and you’ve already booked with us.', retryable: false } } }); }
    return route.fulfill({ headers, json: { data: { saved: true } } });
  });
  await page.goto(`${origin}/care/journey/${id}`);
  const panel = page.getByRole('region', { name: 'Payment' });
  await panel.getByRole('button', { name: 'Pay $420.00 securely' }).waitFor();
  assert.equal(await panel.getByLabel('Friend’s code').inputValue(), 'ABCD-2345');
  await panel.getByRole('button', { name: 'Use this code' }).click();
  await panel.getByText('you’ve already booked with us').waitFor();
  await panel.screenshot({ path: `${shots}/referral-code.png` });
  await panel.getByRole('button', { name: 'Use this code' }).click();
  await panel.getByText('We’ve noted who sent you.').waitFor(); await panel.getByRole('button', { name: 'Pay $420.00 securely' }).waitFor();
  assert.equal(await panel.getByLabel('Friend’s code').count(), 0);
  assert.deepEqual(codes, ['ABCD-2345', 'ABCD-2345']);
  assert.equal(await page.evaluate(() => localStorage.getItem('skycar-friend-code')), null);
  await fits();
  await panel.screenshot({ path: `${shots}/referral-payment.png` });
  // A $20 discount from before 1 January 2027 still shows on its booking.
  credit = discounted;
  await page.reload(); await panel.getByRole('button', { name: 'Pay $400.00 securely' }).waitFor(); await panel.getByText('Friend discount').waitFor();
  payment = { status: 'held', amount_cents: 40000, held_at: at(0) };
  state = 'completed';
  await page.reload();
  await panel.getByRole('heading', { name: 'You’ve paid $400.00' }).waitFor();
  await panel.getByText('−$20.00').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Invite a friend and get 250 points' }).getAttribute('href'), '/garage/invite');

  // ---- The points this job gives, next to the payment: never there before the job is finished, and only while the bar is on. ----
  const earn = page.locator('.job-points');
  assert.equal(await earn.count(), 0, 'nothing without an answer from the server');
  points = { bar: 'closed', extra_cents: 0 }; payment = { status: 'not_requested' }; state = 'scheduled'; credit = null;
  await page.reload(); await panel.getByText('You’ll earn 420 points towards a surprise reward once the job is finished. Set up your Garage to collect them.').waitFor();
  await fits(); await panel.screenshot({ path: `${shots}/points-pay.png`, style: '.app-dock{display:none}' });
  points = { bar: 'open', extra_cents: 0 }; payment = { status: 'held', amount_cents: 42000, held_at: at(0) };
  await page.reload(); await panel.getByText('You’ll earn 420 points towards a surprise reward once the job is finished.').waitFor();
  await panel.screenshot({ path: `${shots}/points-paid.png`, style: '.app-dock{display:none}' });
  points = { bar: 'open', extra_cents: 15050 }; payment = { ...payment, partial_refunded_cents: 2000 }; state = 'completed';
  await page.reload(); await earn.getByText('You earned 550 points towards a surprise reward.').waitFor(); assert.equal(await earn.count(), 1);
  assert.equal(await earn.getByRole('link', { name: 'See your reward bar' }).getAttribute('href'), '/garage#reward');
  await fits(); await page.locator('.journey-completion-outcome').screenshot({ path: `${shots}/points-finished.png`, style: '.app-dock{display:none}' });
  points = { bar: 'unlocked', extra_cents: 0 }; await page.reload(); await earn.getByText('You’ve unlocked a reward.').waitFor();
  points = { bar: 'done', extra_cents: 0 }; await page.reload(); await page.getByRole('heading', { name: 'Your job is finished' }).waitFor(); assert.equal(await earn.count(), 0, 'the reward comes once');
  points = { bar: 'open', extra_cents: 0 }; payment = { status: 'refunded', amount_cents: 42000, refunded_at: at(0) }; await page.reload(); await page.getByRole('heading', { name: 'Skycar refunded $420.00' }).waitFor(); assert.equal(await earn.count(), 0);

  // ---- Staff looking at an unpaid booking: they can't pay, so they are told why instead of getting a Pay button. ----
  payment = { status: 'not_requested' }; state = 'scheduled'; staff_view = true;
  await page.reload();
  await page.getByText('You’re signed in as Skycar staff.').waitFor();
  assert.equal(await page.getByRole('button', { name: /^Pay / }).count(), 0);
  assert.equal(await page.getByRole('link', { name: 'sign out' }).getAttribute('href'), '/auth/sign-out');
  await fits();
  await page.screenshot({ path: `${shots}/staff-view.png` });

  assert.deepEqual(errors, []);
  console.log('PASS: a customer shares a code, their friend enters it before paying, and nothing shows while it is off.');
} finally { await browser?.close(); for (const server of servers) server.kill('SIGTERM'); }
