// Mocked browser acceptance: a booking sent without an account ends up in the customer's Garage once they confirm their email.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3271', shots = process.env.SKYCAR_SHOTS, account = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now = new Date().toISOString();
const id = '11111111-1111-4111-8111-111111111111', carId = '00000000-0000-4000-8000-000000000001', name = '2015–2019 Mercedes-Benz GLC, white (SUV)';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3271'], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: 'practice', FEATURE_ACCOUNTS: 'true' } });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [], car = { id: carId, make: 'Mercedes-Benz', model: 'GLC', variant: null, year: 2015, year_to: 2019, registration: 'TEST123', registration_state: 'SA', body_style: 'suv', colour: 'white', revision: 1, archived_at: null, created_at: now, updated_at: now };
  async function open({ signedIn = false, sentHere = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
    await context.addInitScript(({ id, now, name, sentHere }) => { sessionStorage.setItem('skycar-opening', '1'); if (sentHere) localStorage.setItem('skycar-requests', JSON.stringify([{ id, vehicle: name, at: Date.parse(now) }])); }, { id, now, name, sentHere });
    const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
    const live = { signedIn, mine: null, answers: [], sent: null, link: null, failNext: false };
    const booking = { id, vehicle: name, service: 'repair', created_at: now }, headers = { 'X-Skycar-Account': account };
    const refuse = route => route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'Sign in.', fieldErrors: {}, retryable: false } } });
    await page.route('**/api/v1/care/replies', route => route.fulfill({ json: { data: { signed_in: live.signedIn, waiting: false, replies: [] } } }));
    await page.route(`**/api/v1/care/journey/${id}/replies`, route => route.fulfill({ json: { data: { state: 'review', signed_in: false, waiting: true, replies: [] } } }));
    await page.route('**/api/v1/garage/invoices', route => route.fulfill({ json: { data: { on: false, invoices: [] } }, headers }));
    await page.route(`**/api/v1/garage/vehicles/${carId}/**`, route => route.fulfill({ status: 204, headers }));
    await page.route('**/api/v1/garage/vehicles?*', route => !live.signedIn ? refuse(route) : route.fulfill({ json: { data: { items: live.mine && !route.request().url().includes('archived=true') ? [car] : [], nextCursor: null }, meta: { accountId: account } } }));
    await page.route('**/api/v1/care/requests?*', route => !live.signedIn ? refuse(route) : route.fulfill({ json: { data: { items: [], next_cursor: null, evaluated_at: now } } }));
    await page.route('**/api/v1/garage/guest-bookings', route => {
      if (!live.signedIn) return refuse(route);
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON(); live.answers.push(body); assert.equal(body.account, account);
        if (body.mine && body.phone !== '0400000000') return route.fulfill({ status: 409, json: { error: { code: 'PHONE_MISMATCH', message: 'That isn’t the phone number on this booking.', retryable: false } } });
        if (live.failNext) { live.failNext = false; return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Later.', retryable: true } } }); }
        live.mine = body.mine; return route.fulfill({ json: { data: { saved: true } }, headers });
      }
      return route.fulfill({ json: { data: { waiting: live.mine === null ? [booking] : [], added: live.mine ? [{ ...booking, vehicle_id: carId, journey_state: 'quotes_ready', completion_review_state: null, payment_due: false, new_messages: false }] : [] } }, headers });
    });
    await page.route(`**/api/v1/care/journey/${id}/garage`, route => { live.answers.push({ here: true, ...route.request().postDataJSON() }); live.mine = true; return route.fulfill({ json: { data: { saved: true } }, headers }); });
    await page.route('**/api/v1/care/guest-requests', route => { live.sent = route.request().postData(); return route.fulfill({ status: 201, json: { data: { id, stage: 'request_received', created_at: now } } }); });
    await page.route('**/api/v1/auth/sign-up', route => { live.link = route.request().postDataJSON(); return route.fulfill({ json: { data: { emailSent: true } } }); });
    const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
    const shot = async file => {
      for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${file} fits ${width}px`); }
      if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: `${shots}/${file}.png`, fullPage: true }); }
    };
    return { context, page, live, shot };
  }

  // Book without an account. The plate goes along for the Garage, apart from the words technicians read.
  {
    const { context, page, live, shot } = await open();
    await page.goto(`${origin}/care/scan?for=cleaning`);
    await page.locator('.car-photo-actions .cam-library input').setInputFiles('public/images/quote-car-front.webp');
    await page.getByRole('button', { name: 'Yes, that’s my car' }).click(); await page.getByRole('heading', { name: 'Show us the inside' }).waitFor();
    const next = page.locator('.guest-flow-actions button[type=submit]');
    await next.click(); await page.getByLabel('Suburb').fill('Adelaide'); await page.locator('input[name=postcode]').fill('5000'); await next.click();
    await page.getByLabel('Name').fill('Test Person'); await page.locator('input[name=email]').fill('test@skycar.example'); await page.locator('input[name=phone]').fill('0400000000');
    await page.getByText('Technicians don’t see the plate.').waitFor(); await shot('1-before-sending');
    await page.locator('input[name=consent]').check(); await next.click(); await page.getByRole('heading', { name: 'Your request is in.' }).waitFor();
    const { car: kept, ...request } = JSON.parse(live.sent);
    assert.equal(kept.registration, 'TEST123'); assert.equal(kept.make, 'Mercedes-Benz'); assert.equal(JSON.stringify(request).includes('TEST123'), false);
    const button = page.getByRole('button', { name: 'Email me a link to my Garage' }); await button.waitFor(); await shot('2-request-sent');
    assert.equal(await page.getByRole('link', { name: 'Sign in', exact: true }).getAttribute('href'), '/auth/sign-in?next=%2Fgarage');
    await button.click(); await page.getByText('Check your email').waitFor(); assert.deepEqual(live.link, { email: 'test@skycar.example', next: '/garage' }); await shot('3-link-sent');
    await context.close();
  }
  // The same phone, now signed in: the car and the booking are there without a question.
  {
    const { context, page, live, shot } = await open({ signedIn: true, sentHere: true });
    await page.goto(`${origin}/garage`); await page.getByRole('link', { name: 'Open Mercedes-Benz GLC' }).waitFor(); await page.getByText(`Your booking for ${name} is in your Garage.`).waitFor();
    assert.deepEqual(live.answers, [{ here: true, account }]); assert.equal(await page.getByRole('button', { name: 'Not mine' }).count(), 0); await shot('4-garage-same-phone');
    await page.goto(`${origin}/garage/jobs`); await page.getByRole('heading', { name: /^Needs you/ }).waitFor(); await page.getByText('Quote ready', { exact: true }).waitFor();
    assert.equal(await page.getByRole('link', { name: /Review quotes/ }).getAttribute('href'), `/care/journey/${id}`); assert.equal(await page.getByRole('region', { name: 'Your requests' }).count(), 0, 'shown once'); await shot('5-my-jobs');
    await context.close();
  }
  // Another phone: anyone can mistype an email, so it asks first and nothing is added before the answer.
  {
    const { context, page, live, shot } = await open({ signedIn: true });
    await page.goto(`${origin}/garage`); await page.getByRole('heading', { name: 'Is this yours?' }).waitFor(); await page.waitForTimeout(300); assert.deepEqual(live.answers, []); await shot('6-garage-other-phone');
    live.failNext = true; const add = page.getByRole('button', { name: `Add ${name} to my Garage` });
    const number = page.getByLabel('The phone number you booked with'), confirm = page.getByRole('button', { name: 'Confirm' });
    await add.click(); await number.fill('0400000001'); await confirm.click(); await page.getByRole('alert').filter({ hasText: 'That isn’t the phone number' }).waitFor(); await shot('7-phone-number');
    await number.fill('0400000000'); await confirm.click(); await page.getByRole('alert').filter({ hasText: 'We couldn’t save that.' }).waitFor();
    await page.getByRole('button', { name: `${name} is not mine` }).click(); await page.getByText('We won’t show that booking again.').waitFor(); assert.equal(await page.getByRole('link', { name: 'Open Mercedes-Benz GLC' }).count(), 0);
    await page.getByRole('button', { name: 'It is mine' }).click(); await number.fill('0400000000'); await confirm.click(); await page.getByRole('link', { name: 'Open Mercedes-Benz GLC' }).waitFor();
    assert.deepEqual(live.answers.map(item => item.mine), [true, true, false, true]);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('guest-garage: ok');
} finally { await browser?.close(); server.kill(); }
