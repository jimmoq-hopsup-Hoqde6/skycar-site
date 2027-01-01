// Mocked browser acceptance: the car page in the Garage (docs/GARAGE_CAR_PAGE.md).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3247', A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', id = '00000000-0000-4000-8000-000000000001';
const day = days => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(new Date(Date.now() + days * 86400000));
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3247'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, ...(process.env.SKYCAR_SHOTS ? { deviceScaleFactor: 2 } : {}) });
  page.setDefaultTimeout(8000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const shot = name => process.env.SKYCAR_SHOTS ? page.waitForLoadState('networkidle').then(() => page.screenshot({ path: `${process.env.SKYCAR_SHOTS}/${name}.png`, fullPage: true })) : null;
  const fits = async () => { for (const width of [320, 390, 768, 1024, 1280, 1440]) { await page.setViewportSize({ width, height: 1000 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}`); } };

  let account = A, mode = 'ok', next = 1, invoices = [];
  let picture = 'off';
  const sent = [], event = (event_type, payload, days = 0) => ({ id: `event-${next++}`, event_type, occurred_at: new Date(Date.now() + days * 86400000).toISOString(), source: 'garage', payload });
  const vehicle = { id, make: 'BMW', model: 'X5', variant: 'xDrive30d M Sport', year: 2019, registration: 'DEMO01', registration_state: 'SA', year_to: null, body_style: 'suv', colour: 'grey', revision: 1, archived_at: null, created_at: '2026-09-20T00:00:00Z', updated_at: '2026-09-20T00:00:00Z' };
  const car = { vehicle, details: null, entries: [], files: [], history: { items: [event('vehicle_added', {}, -300)], nextCursor: null } };
  const ok = (route, data) => route.fulfill({ json: { data, meta: { accountId: account } } });
  const fail = (route, status, code, retryable = false) => route.fulfill({ status, json: { error: { code, message: `Synthetic ${code}`, fieldErrors: {}, retryable } } });
  await page.route('**/api/v1/garage/vehicles?*', route => ok(route, { items: [vehicle], nextCursor: null }));
  await page.route('**/api/v1/garage/invoices', route => route.fulfill({ json: { data: { on: true, invoices } }, headers: { 'X-Skycar-Account': account } }));
  await page.route(`**/api/v1/garage/vehicles/${id}/**`, async route => {
    const request = route.request(), path = new URL(request.url()).pathname.split(id)[1], headers = request.headers();
    if (request.method() === 'GET') {
      if (path === '/photo') return route.fulfill({ status: 204, headers: { 'X-Skycar-Account': account } });
      if (path === '/picture') return picture === 'ready' || picture === 'white' ? route.fulfill({ path: `public/images/quote-car-side${picture === 'white' ? '-cut' : ''}.webp`, contentType: 'image/webp', headers: picture === 'white' ? { 'X-Skycar-Shown-In': 'white' } : {} }) : route.fulfill({ status: 204, headers: { 'X-Skycar-Picture': picture } });
      if (path.startsWith('/files/')) return route.fulfill({ path: 'public/images/quote-car-front.webp', contentType: 'image/webp' });
      return mode === 'signedout' ? fail(route, 401, 'UNAUTHENTICATED') : mode === 'offline' ? fail(route, 503, 'TEMPORARILY_UNAVAILABLE', true) : ok(route, account === B ? { ...car, vehicle: { ...vehicle, model: 'Other owner' }, entries: [], details: null } : car);
    }
    assert.equal(headers['x-skycar-account'], account, 'every change names its account');
    if (request.method() === 'DELETE') { car.files = car.files.filter(file => !path.endsWith(file.id)); return ok(route, { removed: true }); }
    const key = headers['idempotency-key'];
    if (path === '/documents' || path === '/photo') {
      car.files.unshift({ id: key, purpose: path === '/photo' ? 'vehicle_original' : 'vehicle_document', mime_type: headers['content-type'], size_bytes: 2048, label: path === '/photo' ? null : decodeURIComponent(headers['x-file-name']), created_at: new Date().toISOString() });
      return ok(route, {});
    }
    const { command, payload } = request.postDataJSON(); sent.push({ key, command, payload });
    if (mode === 'uncertain') { mode = 'ok'; return fail(route, 503, 'TEMPORARILY_UNAVAILABLE', true); }
    if (command === 'details') car.details = { ...car.details, ...payload };
    else if (command === 'finish') car.entries.find(entry => entry.id === payload.entry_id).done_at = new Date().toISOString();
    else if (command === 'remove') car.entries = car.entries.filter(entry => entry.id !== payload.entry_id);
    else car.entries.unshift({ id: key, kind: command, on_date: null, km: null, body: null, done_at: null, created_at: new Date().toISOString(), ...payload });
    if (['odometer', 'service'].includes(command)) car.history = { ...car.history, items: [event(`${command}_added`, { km: payload.km, body: payload.body }, Math.round((Date.parse(payload.on_date) - Date.now()) / 86400000)), ...car.history.items].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)) };
    return ok(route, { saved: true });
  });
  const button = (name, exact = true) => page.getByRole('button', { name, exact }), card = name => page.getByRole('region', { name, exact: true }), dialog = page.getByRole('dialog');
  const save = async text => { await dialog.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('status').filter({ hasText: text }).waitFor(); assert.equal(await dialog.count(), 0); };

  // From the Garage to a car with nothing saved: nothing is made up.
  await page.goto(`${origin}/garage`);
  await page.getByRole('link', { name: 'Open BMW X5' }).waitFor();
  await page.getByRole('img', { name: 'Drawing of a grey SUV' }).waitFor(); await page.locator('.garage-scene [data-ready] image[href$="-side-cut.webp"]').waitFor({ state: 'attached' });
  await shot('garage-list'); await fits(); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('link', { name: 'Open BMW X5' }).click();
  await page.getByRole('heading', { name: 'BMW X5', level: 1 }).waitFor();
  assert.equal(new URL(page.url()).pathname, `/garage/vehicles/${id}`);
  await button('Add your dates', false).waitFor();
  assert.equal(await page.getByText('All good').count(), 0);
  await fits(); await page.setViewportSize({ width: 390, height: 844 }); await shot('car-empty-phone'); await page.setViewportSize({ width: 1440, height: 1000 });

  // Without a photo: the drawing, no car when its type or colour is missing, or a sample picture, which says so when it isn't in the car's own colour.
  const open = async state => { picture = state; await page.reload(); await card('Odometer').waitFor(); };
  for (const unknown of [{ body_style: null }, { colour: null }, { body_style: null, colour: null }]) { // saved before both were asked for: no guess, and still editable
    const before = { ...vehicle }; Object.assign(vehicle, unknown); await open('none');
    await page.getByText('Add your car’s type and colour, or a photo, to see it here.').waitFor(); assert.equal(await page.getByRole('img', { name: /^Drawing of/ }).count(), 0);
    await page.setViewportSize({ width: 320, height: 844 }); await fits(); await page.setViewportSize({ width: 390, height: 844 }); await shot('car-unknown-phone'); await page.setViewportSize({ width: 1440, height: 1000 });
    await button('Edit car').click(); assert.equal(await dialog.locator('form').evaluate(form => form.checkValidity()), true); await dialog.getByRole('button', { name: 'Cancel' }).click();
    Object.assign(vehicle, before);
  }
  await open('none');
  await button('Edit car').click(); assert.equal(await dialog.getByLabel(/^Colour/).inputValue(), 'grey'); assert.equal(await dialog.getByLabel(/^Type of car/).inputValue(), 'suv'); await dialog.getByRole('button', { name: 'Cancel' }).click();
  await open('ready');
  await page.getByRole('img', { name: 'Sample picture: grey 2019 BMW X5' }).waitFor(); await page.getByText('Sample picture, not your own car').waitFor(); assert.equal(await page.locator('.garage-scene').count(), 1, 'a sample car stands on the glossy floor');
  const mirrored = () => page.locator('canvas.garage-reflection').evaluate(canvas => canvas.width > 0 && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0));
  assert.equal(await mirrored(), false, 'a picture with its own background is not mirrored');
  await open('white'); await page.getByRole('img', { name: 'Sample picture: white 2019 BMW X5' }).waitFor(); await page.getByText('Shown in white. Sample picture, not your own car').waitFor(); for (let i = 0; i < 50 && !await mirrored(); i++) await page.waitForTimeout(100); assert.ok(await mirrored(), 'the car is mirrored in the floor'); await shot('car-in-white');
  await open('none'); await page.getByRole('img', { name: 'Drawing of a grey SUV' }).waitFor(); assert.equal(await page.getByText('Sample picture').count(), 0);

  // Odometer: an unclear failure keeps the form, and the retry reuses its key.
  await button('Add reading →').or(button('Add reading')).first().click();
  await dialog.getByLabel('Kilometres on the dash').fill('78,420');
  mode = 'uncertain';
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await dialog.getByRole('alert').waitFor();
  await save('Reading added.');
  assert.equal(sent.length, 2); assert.deepEqual(sent[0], sent[1]); assert.equal(sent[0].payload.km, 78420);
  await card('Odometer').getByText('78,420 km').waitFor();

  await card('Next service').getByRole('button').click();
  await dialog.getByLabel('Due by date').fill(day(80)); await dialog.getByLabel('Due at kilometres').fill('84000'); await save('Next service saved.');
  await card('Next service').getByText('In 5,580 km').waitFor();
  await card('Registration').getByRole('button').click();
  await dialog.getByLabel('Registration expires').fill(day(200)); await save('Registration date saved.');
  const [calendar] = await Promise.all([page.waitForEvent('download'), button('Add to calendar').click()]);
  assert.equal(calendar.suggestedFilename(), 'registration.ics');
  await card('Insurance').getByRole('button').click();
  await dialog.getByLabel('Type of cover').selectOption('comprehensive'); await dialog.getByLabel('Insurer').fill('Example Insurance'); await dialog.getByLabel('Renews on').fill(day(150)); await save('Insurance saved.');
  await button('Add fuel, gearbox and VIN', false).click();
  await dialog.getByLabel('Fuel').selectOption('diesel'); await dialog.getByLabel('Gearbox').selectOption('automatic'); await dialog.getByLabel('VIN').fill('EXAMPLE0000000001'); await save('Details saved.');
  await button('All good', false).waitFor();
  await button('Log a service', false).click();
  await dialog.getByLabel('Date of the service').fill(day(-280)); await dialog.getByLabel('Kilometres (optional)').fill('72310'); await dialog.getByLabel('What was done').fill('Oil and filters'); await save('Service logged.');
  await card('Odometer').getByText('78,420 km').waitFor();
  await card('Recent activity').getByText('Service logged').waitFor();
  assert.equal(await page.getByRole('link', { name: /Book car care/ }).getAttribute('href'), `/care/request/garage?vehicle=${id}`);
  await page.getByRole('status').waitFor(); await page.reload(); await card('Odometer').waitFor(); await page.setViewportSize({ width: 1440, height: 1130 }); await shot('car-desktop');
  await fits(); await page.setViewportSize({ width: 390, height: 844 }); await shot('car-phone'); await page.setViewportSize({ width: 1440, height: 1000 });

  // Reminders: due soon, done, and removing takes two taps.
  await button('Add a reminder', false).first().click();
  await dialog.getByLabel('What to remember').fill('New front tyres'); await dialog.getByLabel('Date', { exact: true }).fill(day(5)); await save('Reminder added.');
  await button('1 due soon or overdue').click();
  assert.equal(new URL(page.url()).hash, '#reminders');
  await page.getByText('In 5 days', { exact: false }).last().waitFor();
  await shot('car-reminders');
  await button('Done: New front tyres').click(); await page.getByText('Marked as done.').waitFor();
  await page.getByText('Done', { exact: true }).click(); await button('Remove New front tyres').click(); await button('Yes, remove').click(); await page.getByText('Removed.').waitFor();
  assert.equal(car.entries.some(entry => entry.kind === 'reminder'), false);

  // Documents, with Skycar's own invoices for this car only.
  invoices = [{ id: 'i1', number: 1001, kind: 'invoice', gst: true, issued_at: '2026-12-22T00:00:00Z', total_cents: 75900, vehicle: 'BMW X5', vehicle_id: id, saved: true }, { id: 'i2', number: 1002, kind: 'invoice', gst: true, issued_at: '2026-12-22T00:00:00Z', total_cents: 100, vehicle: 'Other', vehicle_id: null, saved: true }];
  await button('Documents').click();
  await page.getByRole('link', { name: 'Tax invoice 1001' }).waitFor(); assert.equal(await page.getByRole('link', { name: 'Tax invoice 1002' }).count(), 0);
  await button('Add a document').click();
  await dialog.locator('input[type=file]').setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(4_000_001) });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click(); await dialog.getByText('This file is over 4 MB.').waitFor();
  await dialog.locator('input[type=file]').setInputFiles({ name: 'Service – März.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 test') });
  await save('Document added.'); await page.getByRole('link', { name: 'Service – März.pdf' }).waitFor();
  await shot('car-documents');
  await button('Photos').click(); await button('Add a photo').click();
  await dialog.locator('input[type=file]').setInputFiles('public/images/quote-car-front.webp'); await save('Photo added.');
  await page.getByRole('img', { name: 'Your BMW X5' }).waitFor(); await shot('car-photos');
  await button('Remove photo added', false).click(); await button('Yes, remove').click(); await page.getByText('No photos yet.').waitFor();
  await button('Notes').click(); await button('Add a note').click(); await dialog.getByLabel('Note').fill('PRIVATE NOTE'); await save('Note added.'); await page.getByText('PRIVATE NOTE').waitFor();
  await page.reload(); await page.getByText('PRIVATE NOTE').waitFor(); // the address remembers the section

  // Coming back to the page: a dropout keeps a half-typed form, another account or a signed-out one never sees it.
  const back = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await button('Add a note').click(); await dialog.getByLabel('Note').fill('HALF TYPED');
  mode = 'offline'; await back(); await page.getByRole('heading', { name: 'We couldn’t open your car' }).waitFor();
  assert.equal(await page.getByText('PRIVATE NOTE').isVisible(), false); assert.equal(await page.locator('dialog').isVisible(), false);
  mode = 'ok'; await back(); await dialog.waitFor(); assert.equal(await dialog.getByLabel('Note').inputValue(), 'HALF TYPED');
  account = B; await back(); await page.getByRole('heading', { name: 'BMW Other owner' }).waitFor();
  assert.equal(await page.getByText('PRIVATE NOTE').count(), 0); assert.equal(await page.locator('dialog').count(), 0);
  mode = 'signedout'; await back(); await page.getByRole('heading', { name: 'Your Garage is private' }).waitFor();
  assert.equal(await page.locator('.car-page').count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Sign in', exact: true }).getAttribute('href'), `/auth/sign-in?next=${encodeURIComponent(`/garage/vehicles/${id}`)}`);

  // An archived car can be read but not changed.
  mode = 'ok'; account = A; vehicle.archived_at = '2026-12-01T00:00:00Z'; await page.goto(`${origin}/garage/vehicles/${id}`); await card('Odometer').getByText('78,420 km').waitFor();
  for (const name of ['Edit car', 'Add reading', 'Add a note', 'Add a document']) assert.equal(await button(name, false).count(), 0, name);
  assert.deepEqual(errors, []);
  console.log('PASS: Garage car page');
} finally { await browser?.close(); server.kill(); }
