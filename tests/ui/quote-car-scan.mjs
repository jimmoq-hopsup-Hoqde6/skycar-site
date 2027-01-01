// The customer picks a service, photographs the front of the car, sees it in its own colour and carries on.
// The photo service is a stand-in on this computer and PlateAPI is never called: lookups are answered in the browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const shots = process.env.EVIDENCE;
const start = async (port, extra) => {
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: '', ...extra } });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) return { server, origin }; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  server.kill('SIGTERM'); throw new Error('test server must start');
};
const servers = [];
let browser;
try {
  const practice = await start(3210, { VEHICLE_LOOKUP: 'practice' }); servers.push(practice.server);
  const on = await start(3211, { VEHICLE_LOOKUP: 'on', PLATEAPI_KEY: 'test-key', VEHICLE_LOOKUP_KEEP_DAYS: '30', QUOTING_SERVICE_URL: 'http://127.0.0.1:9' }); servers.push(on.server);
  const off = await start(3212, {}); servers.push(off.server);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  const open = async url => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
    // Past the opening door, as on a second page view; tests/ui/opening.mjs covers the door itself.
    await page.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
    await page.goto(url); return page;
  };
  const shot = async (page, name) => {
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`);
  };
  const heading = (page, name) => page.getByRole('heading', { level: 1, name }).waitFor();
  const coverage = coverageRoute(({ postcode }) => postcode === '5000' ? 'available' : 'unavailable');
  const photo = 'public/images/quote-car-front.webp';
  const scan = page => page.locator('.car-photo-actions .cam-library input').setInputFiles(photo);

  // Practice: scratch repair, from the first screen to the request form.
  const page = await open(practice.origin);
  const calls = []; page.on('request', request => { if (request.url().includes('/vehicles/')) calls.push(request.url()); });
  assert.equal(await page.locator('.home-actions a[href^="/care"]:not(.home-example)').count(), 1, 'one way to book on the first page');
  // On a small phone the bottom bar never cuts the main button, with and without the demo's second button.
  for (const origin of [practice.origin, off.origin]) {
    const small = await open(origin);
    for (const [width, height] of [[320, 568], [360, 640], [375, 553], [375, 667], [390, 664]]) {
      await small.setViewportSize({ width, height });
      const room = await small.evaluate(() => document.querySelector('.app-dock').getBoundingClientRect().top - document.querySelector('.home-primary').getBoundingClientRect().bottom);
      assert.ok(room >= 8, `main button clears the bottom bar at ${width}x${height}, ${Math.round(room)}px`);
    }
    await small.close();
  }
  // A phone in light mode gets the same black quote screen.
  const light = await open(`${practice.origin}/care/quote`), card = () => light.locator('.quote-screen article').evaluate(item => getComputedStyle(item).backgroundColor);
  await light.emulateMedia({ colorScheme: 'light' }); const inLight = await card();
  await light.emulateMedia({ colorScheme: 'dark' }); assert.equal(inLight, await card()); assert.equal(inLight, 'rgb(19, 20, 21)'); await light.close();
  await page.getByRole('link', { name: 'Book a service' }).click();
  await heading(page, 'How can we help?'); await shot(page, '1-services');
  assert.equal(await page.getByRole('navigation', { name: 'App navigation' }).getByRole('link', { name: 'Care' }).getAttribute('href'), '/care/start', 'Care in the bottom bar starts in the same place');
  await page.getByRole('link', { name: 'Scratch repair' }).click();
  await heading(page, 'Scan the front of your car'); await shot(page, '2-scan');
  await scan(page); await heading(page, 'Finding your car…');
  await heading(page, '2015–2019 Mercedes-Benz GLC, white');
  await page.getByText('Practice example.').waitFor(); await shot(page, '3-found');
  await page.getByRole('button', { name: 'Yes, choose the damage' }).click();
  await heading(page, 'Where’s the damage?');
  assert.equal(await page.locator('.ev-scene [data-colour="white"]').count(), 1, 'the car is shown in the customer’s colour');
  assert.equal(await page.locator('.vehicle-types').count(), 0, 'the style is already known');
  await page.locator('label', { hasText: 'Panel or area' }).locator('select').selectOption('right-front-door');
  assert.equal(await page.locator('label', { hasText: 'Damage type' }).locator('select').inputValue(), 'scratch');
  await page.locator('.photo-box').click();
  await page.locator('.cam-guide .cam-library input').setInputFiles('public/images/quote-sample-scratch.webp');
  await page.locator('.photo-box').click();
  await page.locator('.cam-library input').setInputFiles('public/images/quote-car-front.webp');
  const spot = page.getByRole('button', { name: 'Mark the damage on your photo' }).first(); await spot.scrollIntoViewIfNeeded();
  const box = await spot.boundingBox(); await spot.click({ position: { x: box.width * 0.25, y: box.height * 0.4 } });
  await page.locator('.spot-ring').waitFor(); await shot(page, '4-damage');
  await page.route(coverage.pattern, coverage.handler);
  let priced = 0; page.on('request', request => { if (request.url().endsWith('/quoting/estimates')) priced++; });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await heading(page, 'Where is your car?');
  await page.getByLabel('Suburb', { exact: true }).fill('Adelaide'); await page.getByLabel('Postcode', { exact: true }).fill('5700');
  await page.getByRole('button', { name: 'See my estimate' }).click(); await page.getByText('We don’t cover 5700 yet').waitFor();
  assert.equal(priced, 0, 'no price before the area is known'); await shot(page, '4b-area');
  await page.getByLabel('Postcode', { exact: true }).fill('5000'); await page.getByRole('button', { name: 'See my estimate' }).click();
  await page.getByRole('button', { name: 'Send to technicians' }).click();
  const vehicle = page.getByLabel('Your car', { exact: true }); await vehicle.waitFor();
  assert.equal(await vehicle.inputValue(), '2015–2019 Mercedes-Benz GLC, white (SUV)');
  assert.equal(await page.locator('input[name="postcode"]').inputValue(), '5000', 'the area is not asked twice');
  // Only what is still missing is asked: no second choice of service or car, and straight on to the contact details.
  await page.getByRole('heading', { level: 2, name: 'Check your job' }).waitFor(); await page.getByText('STEP 1 OF 2').waitFor();
  assert.equal(await page.getByText('Choose from Garage').count() + await page.getByRole('radio', { name: /^(Repair|Cleaning)/ }).count(), 0, 'service and car are not asked again');
  await shot(page, '4c-check-job');
  await page.getByRole('button', { name: 'Change area' }).click(); await page.getByLabel('Postcode', { exact: true }).fill('5700');
  await page.getByRole('button', { name: 'Back', exact: true }).click(); await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { level: 2, name: 'Where is your car?' }).waitFor(); await page.getByText('We don’t cover 5700 yet').waitFor();
  await page.getByLabel('Postcode', { exact: true }).fill('5000'); await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { level: 2, name: 'How can we reach you?' }).waitFor(); await page.getByText('STEP 2 OF 2').waitFor(); await page.getByText('Repair · Adelaide 5000 · 2 photos').waitFor(); await shot(page, '4d-contact');
  await page.getByRole('button', { name: 'Back', exact: true }).click(); await page.getByText('Your area: Adelaide 5000').waitFor();
  // The ring travels on the photo itself: look for its amber at the ring's left edge.
  const sent = page.locator('.repair-pair img').first(); await sent.waitFor();
  const amber = await sent.evaluate(async image => {
    await image.decode(); const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const [r, g, b] = context.getImageData(Math.round(canvas.width * 0.15), Math.round(canvas.height * 0.4), 1, 1).data; return r > 200 && g > 120 && b < 110;
  });
  assert.ok(amber, 'the ring is drawn on the photo technicians get');
  assert.deepEqual(calls, [], 'practice mode sends nothing');

  // Practice: typing the plate, a plate with no car, and choosing by hand.
  const typing = await open(`${practice.origin}/care/quote`);
  await typing.getByRole('button', { name: 'Type my number plate' }).click();
  await typing.getByRole('button', { name: 'Find my car' }).click(); await typing.getByText('Enter your number plate').waitFor();
  await typing.getByRole('textbox', { name: 'Number plate' }).fill('none 99'); await typing.getByRole('button', { name: 'Find my car' }).click();
  await heading(typing, 'We couldn’t find your car'); await typing.getByText('We found no car for NONE99 · SA').waitFor();
  await typing.getByRole('button', { name: 'Type my number plate' }).click();
  await typing.getByRole('textbox', { name: 'Number plate' }).fill('test123'); await typing.getByRole('button', { name: 'Find my car' }).click();
  await heading(typing, '2015–2020 Toyota Hilux');
  await typing.getByRole('button', { name: 'Choose my car by hand' }).click();
  // Nothing is known yet, so no car is drawn until both the type and colour are chosen.
  await heading(typing, 'What does your car look like?'); assert.equal(await typing.locator('.car-stage, .ev-scene').count(), 0);
  await typing.getByRole('button', { name: 'Choose the damage' }).click(); await typing.getByRole('alert').filter({ hasText: 'Choose the type and colour first.' }).waitFor();
  await typing.getByRole('button', { name: 'Hatchback', exact: true }).click(); await typing.getByRole('button', { name: 'Choose the damage' }).click(); await typing.getByRole('alert').filter({ hasText: 'Choose the colour first.' }).waitFor();
  assert.equal(await typing.locator('.car-stage').count(), 0); await typing.getByLabel('Colour').selectOption('blue'); await typing.getByRole('img', { name: 'Example blue hatchback' }).waitFor();
  for (const width of [320, 390]) { await typing.setViewportSize({ width, height: 844 }); assert.ok(await typing.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}`); }
  await shot(typing, '5-by-hand'); await typing.getByRole('button', { name: 'Choose the damage' }).click();
  await typing.locator('.car-known', { hasText: 'Blue hatchback' }).waitFor(); assert.equal(await typing.locator('.ev-scene [data-colour="blue"]').count(), 1);
  // Changing the car keeps the damage already marked.
  await typing.locator('label', { hasText: 'Panel or area' }).locator('select').selectOption('right-front-door');
  await typing.getByRole('button', { name: 'Change car' }).click(); await typing.getByRole('button', { name: 'Choose my car by hand' }).click();
  await typing.getByRole('button', { name: 'Back', exact: true }).click(); await typing.getByRole('button', { name: 'Choose my car by hand' }).click();
  await typing.getByRole('button', { name: 'Ute', exact: true }).click(); await typing.getByLabel('Colour').selectOption('other'); await typing.getByText('Its colour won’t match yours.', { exact: false }).waitFor();
  assert.equal(await typing.locator('.car-stage').count(), 0); await typing.getByRole('button', { name: 'Choose the damage' }).click();
  assert.equal(await typing.locator('.ev-scene [data-picked="true"]').count(), 1, 'the chosen panel stays');

  // Cleaning: the same photo for the size, then the inside, with no damage step.
  const clean = await open(`${practice.origin}/care/start`);
  await clean.getByRole('link', { name: 'Detailing' }).click(); await scan(clean);
  await clean.getByRole('button', { name: 'Yes, that’s my car' }).click();
  await clean.getByRole('heading', { name: 'Show us the inside' }).waitFor();
  assert.match(await clean.getByLabel('Your car', { exact: true }).inputValue(), /\(SUV\)$/);
  assert.equal(await clean.getByLabel('What would you like done?').inputValue(), 'Full detailing, inside and out.');
  await clean.getByLabel('Add photos of the inside').setInputFiles([photo, photo, photo]); await clean.getByText('3/3').waitFor();
  await shot(clean, '6-cleaning');

  // Switched on: what is sent, several matches, and an unreadable plate.
  const live = await open(`${on.origin}/care/quote`);
  let reply, request;
  await live.route('**/api/v1/vehicles/identify', route => { request = route.request(); return route.fulfill(reply); });
  await live.getByText('Your photo goes to Anthropic’s AI').waitFor();
  reply = { json: { data: { status: 'unreadable', plate: null, cars: [], style: 'hatch', colour: 'red' } } };
  await scan(live); await heading(live, 'Looks like a red hatchback'); await shot(live, '7-unreadable');
  assert.equal(request.headers()['content-type'], 'image/jpeg');
  const car = (model, year_from) => ({ make: 'Toyota', model, year_from, year_to: null });
  reply = { json: { data: { status: 'found', plate: { text: 'TEST123', state: 'VIC' }, cars: [car('Corolla', 2018), car('Yaris', 2020)], style: null, colour: null } } };
  await live.getByRole('button', { name: 'Type my number plate' }).click();
  await live.getByRole('textbox', { name: 'Number plate' }).fill('TEST123'); await live.getByLabel('State').selectOption('VIC');
  await live.getByRole('button', { name: 'Find my car' }).click(); await heading(live, 'Which one is yours?');
  assert.deepEqual(request.postDataJSON(), { plate: 'TEST123', state: 'VIC' });
  await live.getByRole('button', { name: 'Toyota Yaris, 2020 onwards' }).click();
  await live.locator('.car-known', { hasText: 'Toyota Yaris, 2020 onwards' }).waitFor();
  assert.equal(await live.locator('.ev-scene [data-colour="red"]').count(), 1, 'the colour from the photo is kept');
  // Too soon after the last lookup: say what to do next, keep the look from the photo, and leave every way on open.
  reply = { json: { data: { status: 'lookup_unavailable', wait: true, plate: { text: 'TEST123', state: 'SA' }, cars: [], style: 'suv', colour: 'white' } } };
  const soon = await open(`${on.origin}/care/quote`); await soon.route('**/api/v1/vehicles/identify', route => route.fulfill(reply));
  await scan(soon); await heading(soon, 'Looks like a white SUV'); await soon.getByText('Please wait a minute and try again, or choose your car by hand.').waitFor(); await shot(soon, '7-wait');
  await soon.getByRole('button', { name: 'Choose my car by hand' }).waitFor();
  reply = { json: { data: { status: 'found', plate: { text: 'TEST123', state: 'SA' }, cars: [car('Kluger', 2018)], style: 'suv', colour: null } } };
  await soon.getByRole('button', { name: 'Try again', exact: true }).click(); await heading(soon, 'Toyota Kluger, 2018 onwards, white');
  // A typed plate never gives a colour, so only the colour is asked for.
  const typed = await open(`${on.origin}/care/quote`); reply = { json: { data: { status: 'found', plate: { text: 'TEST123', state: 'SA' }, cars: [car('Kluger', 2018)], style: 'suv', colour: null } } };
  await typed.route('**/api/v1/vehicles/identify', route => route.fulfill(reply));
  await typed.getByRole('button', { name: 'Type my number plate' }).click(); await typed.getByRole('textbox', { name: 'Number plate' }).fill('TEST123'); await typed.getByRole('button', { name: 'Find my car' }).click();
  await heading(typed, 'Toyota Kluger, 2018 onwards'); assert.equal(await typed.locator('.car-stage').count(), 0, 'no car in a made-up colour');
  await typed.getByRole('button', { name: 'Yes, choose the damage' }).click(); await heading(typed, 'What colour is your car?'); assert.equal(await typed.locator('.vehicle-types').count(), 0);
  // The colour can come from a photo, without looking the plate up again. A photo that doesn't show it says so.
  const photos = []; let seen = null; await typed.route('**/api/v1/vehicles/identify?only=looks', route => { photos.push(route.request().headers()['content-type']); return route.fulfill({ json: { data: { status: 'unreadable', plate: null, cars: [], style: 'suv', colour: seen } } }); });
  await typed.getByLabel('Photo for the colour').setInputFiles(photo); await typed.getByText('We couldn’t tell the colour from that photo.', { exact: false }).waitFor(); assert.equal(await typed.getByLabel(/^Colour/).inputValue(), '');
  seen = 'blue'; await typed.getByLabel('Photo for the colour').setInputFiles(photo); await typed.getByText('Colour taken from your photo.', { exact: false }).waitFor(); assert.equal(await typed.getByLabel(/^Colour/).inputValue(), 'blue'); assert.deepEqual(photos, ['image/jpeg', 'image/jpeg']); await shot(typed, '7-colour-photo');
  await typed.getByLabel(/^Colour/).selectOption('white'); await typed.getByRole('img', { name: 'Example white SUV' }).waitFor(); await shot(typed, '7-colour'); await typed.getByRole('button', { name: 'Choose the damage' }).click();
  await typed.locator('.car-known', { hasText: 'Toyota Kluger, 2018 onwards, white' }).waitFor(); assert.equal(await typed.locator('.ev-scene [data-colour="white"]').count(), 1);
  // A slow phone: until its paint arrives there is no car at all, never one in the photographed colour, and the damage can be tapped meanwhile.
  const slow = await open(`${on.origin}/care/quote`), held = []; let hold = true;
  await slow.route('**/*-paint.webp', route => hold ? held.push(route) : route.continue()); await slow.route('**/api/v1/vehicles/identify', route => route.fulfill(reply));
  const unpainted = async (where, colour) => {
    await slow.locator(`${where} [data-colour="${colour}"]`).waitFor({ state: 'attached' }); await slow.waitForTimeout(700);
    assert.equal(await slow.locator(`${where} image`).count(), 0, `${where} shows no car before its colour`);
  };
  await scan(slow); await heading(slow, 'Toyota Kluger, 2018 onwards'); await slow.getByRole('button', { name: 'Yes, choose the damage' }).click(); await heading(slow, 'What colour is your car?');
  await slow.getByLabel(/^Colour/).selectOption('white'); await unpainted('.car-stage', 'white'); await slow.getByRole('button', { name: 'Choose the damage' }).click();
  await unpainted('.ev-scene', 'white'); await slow.getByText('Loading your car…').waitFor();
  const door = await slow.locator('[data-key="right-front-door"]').evaluate(path => { const box = path.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height * 0.6]; });
  await slow.mouse.click(...door); await slow.locator('.ev-scene [data-key="right-front-door"][data-picked="true"]').waitFor(); await shot(slow, '7-slow');
  for (const route of held.splice(0)) await route.abort(); await slow.getByText('The picture is slow to load.', { exact: false }).waitFor(); assert.equal(await slow.locator('.ev-scene image').count(), 0, 'a failed paint never shows another colour');
  hold = false; await slow.locator('.ev-scene [data-ready] image').nth(1).waitFor({ state: 'attached' }); await slow.waitForFunction(() => !document.querySelector('.ev-loading')); await shot(slow, '7-slow-ready');
  reply = { status: 503, json: { error: { message: 'We can’t look up your car right now.' } } };
  await live.getByRole('button', { name: 'Change car' }).click(); await scan(live);
  await live.getByRole('alert').filter({ hasText: 'We can’t look up your car right now.' }).waitFor();
  const policy = await (await fetch(`${on.origin}/privacy`)).text(); assert.match(policy, /PlateAPI/); assert.match(policy, /scrambled form of the plate with the make, model and style for 30 days/);

  // Switched off: the quote opens on the damage, as before.
  const quiet = await open(`${off.origin}/care/quote`);
  await heading(quiet, 'Where’s the damage?'); assert.equal(await quiet.locator('.car-known').count(), 0);
  assert.equal((await fetch(`${off.origin}/care/start`, { redirect: 'manual' })).status, 307);
  assert.equal((await fetch(`${off.origin}/api/v1/vehicles/identify`, { method: 'POST' })).status, 404);
  assert.doesNotMatch(await (await fetch(`${off.origin}/privacy`)).text(), /PlateAPI/);
  assert.deepEqual(errors, []);
  console.log('PASS: service first, then the car from one photo in its own colour, with typing and choosing by hand as backups');
} finally { if (browser) await browser.close(); for (const server of servers) server.kill('SIGTERM'); }
