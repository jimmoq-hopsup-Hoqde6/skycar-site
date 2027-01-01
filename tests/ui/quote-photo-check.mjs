// A photo added on the quote screen is checked straight away and the damage is ringed on it. The quoting service is a
// stand-in on this computer, so no photo leaves it and no AI is used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { coverageRoute } from './support/coverage-fixture.mjs';
import { guestHandler } from '../../src/server/care/guest-http.mjs';
import { manifestBytes } from '../../src/server/care/guest-photos.mjs';
import { groupsFromManifest } from '../../src/domain/quoting/repair-photos.ts';
import { savePhotoChecks } from '../../src/server/quoting/photo-checks.ts';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const mark = (ring, extra = {}) => ({ ring, kind: 'scratch', size: '5_to_15cm', paint: 'surface_only', place: 'flat', sure: true, similar: { jobs: 0, low_cents: null, high_cents: null }, ...extra });
const answers = {
  'front-right-bumper': { status: 'found', retake_reason: null, marks: [mark({ cx: 0.18, cy: 0.16, rx: 0.14, ry: 0.1 }, { similar: { jobs: 4, low_cents: 38000, high_cents: 50000 } })] },
  'left-front-door': { status: 'retake', retake_reason: 'too_dark', marks: [] },
};
let seenPanel = null; // what the stand-in AI says a whole-panel photo shows
let autoAnswer = {}; // changes to the stand-in's answer for a panel's first photo
let slow; // set to hold a photo check back
const scans = [], prices = [];
const service = createServer(async (request, response) => {
  const chunks = []; for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (request.url === '/v1/estimates') {
    prices.push(body.areas);
    const line = { panel: body.areas[0].panel, label: 'Front right bumper corner', low_cents: 38200, high_cents: 43200, note: 'Priced from the damage in the photo.' };
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'estimated', currency: 'AUD', low_cents: 38200, high_cents: 43200, pricing_version: 'test', lines: [line] }));
  }
  if (request.url !== '/v1/photos/scan') return response.writeHead(503).end();
  await slow;
  scans.push({ ...body, key: request.headers.authorization });
  // A panel's first photo is sent as "auto"; a close-up is checked as the chosen panel.
  const answer = body.panel === 'auto' ? { ...answers['front-right-bumper'], detected_panel: seenPanel, ...autoAnswer } : answers[body.panel];
  if (!answer) return response.writeHead(503).end();
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...answer, scan_version: 'test', library_version: 'test', scan_id: 'scan_test' }));
}).listen(0, '127.0.0.1');
await once(service, 'listening');

const start = async (port, extra) => {
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', ...extra } });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) return { server, origin }; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  server.kill('SIGTERM');
  throw new Error('test server must start');
};
const servers = [];
let browser;
try {
  const scanning = { QUOTING_SERVICE_URL: `http://127.0.0.1:${service.address().port}`, QUOTING_SERVICE_KEY: 'test-key', QUOTING_PHOTO_SCAN: 'on' };
  const on = await start(3208, scanning); servers.push(on.server);
  const off = await start(3209, { QUOTING_PHOTO_SCAN: '' }); servers.push(off.server);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const open = async (origin, path = '/care/quote') => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
    await page.goto(origin + path);
    return page;
  };
  const shot = async (page, name) => {
    if (process.env.EVIDENCE) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.EVIDENCE}-${name}.png`, fullPage: true }); }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`);
  };
  // A real tap on the picture, not the list.
  const tap = async (page, panel) => {
    await page.locator('.tap-finger').or(page.locator('.panel-sign[data-chosen]')).first().waitFor();
    const spot = await page.locator(`[data-key="${panel}"]`).evaluate(path => { const box = path.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height * 0.6]; });
    await page.mouse.click(...spot);
  };
  const sign = (page, text) => page.locator('.panel-sign', { hasText: text }).waitFor();
  const wide = 'public/images/quote-car-front.webp', close = 'public/images/quote-sample-scratch.webp';
  const add = (page, file) => page.getByLabel('Use existing photo').setInputFiles(file);
  const more = (page, file) => page.getByLabel('Add another photo of this panel (optional)').setInputFiles(file);
  const toPhotos = page => page.getByRole('button', { name: 'Continue to photos' }).click();
  const estimate = page => page.getByRole('button', { name: 'See my estimate' }).click();

  const page = await open(on.origin);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  // The car comes first: a finger and a sign say what to do, and nothing goes on until a panel is tapped.
  await sign(page, 'Select the panel'); await page.locator('.tap-finger').waitFor(); await shot(page, '1-select');
  assert.equal(await page.locator('input[type=file]').count(), 0, 'no photo before a panel');
  assert.ok(await page.getByRole('button', { name: 'Continue to photos' }).isDisabled());
  await page.getByRole('button', { name: 'Front', exact: true }).click(); await tap(page, 'front-right-bumper');
  await sign(page, 'Front right bumper corner selected'); assert.equal(await page.locator('.tap-finger').count(), 0, 'the finger goes once a panel is chosen');
  await tap(page, 'front-right-bumper'); await sign(page, 'Select the panel');
  await tap(page, 'front-right-bumper'); await shot(page, '2-selected'); await toPhotos(page);

  await page.getByRole('img', { name: 'Front right bumper corner highlighted on your car' }).waitFor(); await shot(page, '3-photos');
  await page.getByText('Your photo is sent to Anthropic’s AI').waitFor();
  seenPanel = 'front-whole'; await add(page, wide);
  await page.getByText('We ringed a scratch. It’s similar to 4 past repairs.').waitFor();
  assert.equal(await page.locator('.panel-question').count(), 0, 'a full bumper and its corner are the same place');
  await page.getByRole('button', { name: 'See my estimate' }).waitFor(); await shot(page, '4-one-photo'); // one clear photo is enough
  // A photo this phone can't show is never added, and the one already there stays.
  await more(page, { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(500)]) });
  await page.getByText('This photo can’t be shown, so it wasn’t added. Try again or choose another one.').waitFor();
  assert.equal(await page.locator('.panel-photo').count(), 1);
  await more(page, close); await page.getByText('We ringed a scratch. It’s similar to 4 past repairs.').nth(1).waitFor();
  const [photo, ring] = await Promise.all(['.ringed img', '.ringed .ring'].map(part => page.locator(part).first().boundingBox()));
  const near = (actual, wanted) => assert.ok(Math.abs(actual - wanted) < 5, `${actual} should be near ${wanted}`);
  near(ring.x + ring.width / 2, photo.x + photo.width * 0.18); near(ring.y + ring.height / 2, photo.y + photo.height * 0.16);
  await shot(page, '4-scanned');
  assert.deepEqual(scans.map(scan => scan.panel), ['auto', 'front-right-bumper']);
  assert.equal(scans[0].key, 'Bearer test-key');
  assert.deepEqual([...Buffer.from(scans[0].image, 'base64').subarray(0, 3)], [255, 216, 255]);

  // A second panel. The phone's Back button returns to the car with everything kept.
  await page.getByRole('button', { name: 'Add another panel' }).click(); await sign(page, 'Front right bumper corner selected');
  await page.getByRole('button', { name: 'Left side', exact: true }).click(); await page.waitForTimeout(300); await tap(page, 'left-front-door');
  await sign(page, '2 panels selected'); await toPhotos(page);
  // A close-up on its own: the app says which view is missing, and the close-up stays with the same repair.
  seenPanel = null; await add(page, close);
  await page.getByRole('button', { name: 'Yes, both are damaged' }).click(); // the same picture was used for the bumper
  await page.getByRole('heading', { name: 'Step back for one more photo' }).waitFor();
  await page.getByText('Show the whole left front door and its surrounding panel gaps.', { exact: false }).waitFor(); await shot(page, '5-step-back');
  assert.equal(await page.getByRole('button', { name: 'See my estimate' }).count(), 0);
  await page.goBack(); await sign(page, '2 panels selected'); await page.goForward();
  const closeUp = await page.locator('.panel-photo img').getAttribute('src');
  seenPanel = 'left-front-door'; await add(page, wide); await page.getByRole('img', { name: 'Close-up', exact: true }).waitFor();
  assert.equal(await page.getByRole('img', { name: 'Close-up', exact: true }).getAttribute('src'), closeUp);
  await page.getByText('We ringed a scratch.').nth(1).waitFor(); await shot(page, '5-two-panels');
  await estimate(page);
  await page.getByRole('heading', { name: 'Damage we found in your photos' }).waitFor();
  assert.equal(await page.locator('.ringed').count(), 4, 'only photos with damage found are shown again');
  await page.getByText('Priced from the damage in the photo.').waitFor();
  const mark1 = { kind: 'scratch', size: '5_to_15cm', paint: 'surface_only' };
  assert.deepEqual(prices[0].map(area => [area.panel, area.photos, area.seen]), [['front-right-bumper', 2, [mark1, mark1]], ['left-front-door', 2, [mark1, mark1]]], 'the chosen panel is the one priced');
  assert.ok(!JSON.stringify(prices).includes('checks'), 'the sealed value stays inside Skycar');
  await shot(page, '6-estimate');

  // The check goes with the request, tied to the exact photo that was checked.
  const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
  let sent;
  await page.route('**/api/v1/care/guest-requests', async route => {
    const request = route.request();
    const data = await new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } }).formData();
    sent = { details: JSON.parse(data.get('details')), photos: await Promise.all(data.getAll('photos').map(async file => Buffer.from(await file.arrayBuffer()))) };
    return route.fulfill({ status: 201, json: { data: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', stage: 'request_received', created_at: new Date().toISOString() } } });
  });
  await page.getByRole('button', { name: 'Send to technicians' }).click();
  await page.getByRole('region', {name:'Your repair photos'}).getByRole('img').nth(3).waitFor();
  await page.getByLabel('Your car', { exact: true }).fill('Synthetic Mazda 3 2020');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Suburb', { exact: true }).fill('Adelaide');
  await page.getByLabel('Postcode', { exact: true }).fill('5000');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Synthetic Tester');
  await page.getByLabel('Email', { exact: true }).fill('photo-check@example.com');
  await page.getByLabel('Phone', { exact: true }).fill('0400000000');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Send my request', exact: true }).click();
  await page.getByRole('heading', { name: 'Your request is in.', exact: true }).waitFor();
  const saved = [];
  await savePhotoChecks({
    db: { from: () => ({ upsert: async rows => { saved.push(...rows); return { error: null }; } }) }, requestId: 'synthetic', secret: 'test-key', seals: sent.details.photo_checks,
    photos: sent.photos.map(bytes => ({ hash: createHash('sha256').update(bytes).digest('hex') })),
  });
  assert.equal(sent.details.photo_checks.length, 4);
  assert.equal(saved.length > 0 && saved[0].slot, 1); assert.equal(saved[0].panel, 'front-right-bumper'); assert.equal(saved[0].marks[0].similar.high_cents, 50000);
  assert.deepEqual(errors, []);
  assert.match(await (await fetch(`${on.origin}/privacy`)).text(), /Anthropic/);

  // The photo looks like another panel: the customer is asked, and their answer is what counts.
  const asked = await open(on.origin);
  await tap(asked, 'right-front-door'); await toPhotos(asked);
  seenPanel = 'left-front-door'; await add(asked, wide);
  await asked.getByRole('heading', { name: 'Is this the right front door?' }).waitFor(); await shot(asked, '7-question');
  assert.equal(await asked.getByRole('button', { name: 'See my estimate' }).count(), 0, 'no price until the customer answers');
  answers['right-front-door'] = answers['front-right-bumper'];
  await asked.getByRole('button', { name: 'Yes, it’s the right front door' }).click();
  assert.equal(await asked.locator('.panel-question').count(), 0);
  await estimate(asked); await asked.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.equal(scans.at(-1).panel, 'right-front-door', 'the photo is checked again as the customer’s panel');
  assert.equal(prices.at(-1)[0].panel, 'right-front-door'); assert.ok(prices.at(-1)[0].seen.length);

  // The other answer, then a change on the car itself: the photos stay.
  const changed = await open(on.origin);
  await tap(changed, 'right-front-door'); await toPhotos(changed); await add(changed, wide);
  await changed.getByRole('button', { name: 'No, it’s the left front door' }).click(); await more(changed, close);
  await changed.getByRole('img', { name: 'Left front door highlighted on your car' }).waitFor();
  await changed.locator('.panel-photo img').nth(1).waitFor();
  const pictures = () => changed.locator('.panel-photo img').evaluateAll(images => images.map(image => image.src)), before = await pictures();
  await changed.getByRole('button', { name: 'Change panel' }).click(); await sign(changed, 'Select the correct panel'); await shot(changed, '8-change');
  await tap(changed, 'left-rear-door');
  await changed.getByRole('img', { name: 'Left rear door highlighted on your car' }).waitFor(); assert.deepEqual(await pictures(), before);
  await estimate(changed); await changed.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.equal(prices.at(-1)[0].panel, 'left-rear-door');

  // A slow scan is waited for, and still asks when it finds another panel.
  const early = await open(on.origin);
  let release; slow = new Promise(resolve => { release = resolve; });
  await tap(early, 'right-front-door'); await toPhotos(early); await add(early, wide);
  await early.getByText('Scanning your photo…').waitFor(); await more(early, close); await shot(early, '9-scanning'); await estimate(early);
  let count = prices.length; await early.waitForTimeout(1500); assert.equal(prices.length, count, 'the price waits for the photo check');
  release(); await early.getByRole('button', { name: 'No, it’s the left front door' }).click();
  assert.equal(prices.length, count, 'no price for a panel in doubt');
  await estimate(early); await early.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.equal(prices.at(-1)[0].panel, 'left-front-door');

  // What isn't clear is asked for in plain words, once, and never blocks the customer.
  const unclear = await open(on.origin); seenPanel = 'right-front-door';
  await tap(unclear, 'right-front-door'); await toPhotos(unclear);
  autoAnswer = { status: 'retake', retake_reason: 'too_blurry', marks: [] }; await add(unclear, wide);
  await unclear.getByText('This photo is blurry. Hold the phone still', { exact: false }).waitFor();
  autoAnswer = { status: 'none_found', marks: [] }; await add(unclear, wide);
  await unclear.getByText('We can’t see the damage in this photo. Move in until', { exact: false }).waitFor(); await shot(unclear, '11-close-up');
  assert.equal(await unclear.locator('.panel-photo').count(), 1, 'a new photo replaces the blurry one');
  await unclear.getByRole('button', { name: 'Continue with the photo I have' }).click(); await estimate(unclear);
  await unclear.getByRole('heading', { name: 'Your repair estimate' }).waitFor(); assert.equal(prices.at(-1)[0].photos, 1);
  await unclear.locator('.repair-card figcaption', { hasText: 'Damage photo' }).waitFor(); assert.equal(await unclear.getByText('Whole panel', { exact: true }).count(), 0);
  autoAnswer = {};

  // A close-up nobody can place, and a photo of the bumper the customer insists is the boot: no guessed price, a technician looks.
  answers.boot = { status: 'retake', retake_reason: 'wrong_subject', marks: [] };
  for (const [name, seen] of [['close-up', null], ['insisted', 'front-right-bumper']]) {
    const lost = await open(on.origin); seenPanel = seen; count = prices.length;
    await lost.getByLabel('Or use the list').selectOption('boot'); await toPhotos(lost); await add(lost, close);
    if (seen) await lost.getByRole('button', { name: 'Yes, it’s the boot lid' }).click();
    await lost.getByText('Without it we won’t guess a price.', { exact: false }).waitFor(); await shot(lost, `14-${name}`);
    await lost.getByRole('button', { name: 'Continue with the photo I have' }).click(); await estimate(lost);
    await lost.getByText('The photos don’t show this panel clearly. A technician will price it.').waitFor(); await shot(lost, `15-${name}-estimate`);
    assert.equal(await lost.locator('.estimate-sum strong').innerText(), 'Technician to price'); assert.equal(prices.length, count, 'the service is not asked for a price');
    assert.ok(await lost.getByRole('button', { name: 'Send to technicians' }).isEnabled());
  }

  // Two panels, with a photo of the second added to the first: it moves, and each panel stays one repair.
  const mixed = await open(on.origin); seenPanel = 'right-guard';
  await tap(mixed, 'right-front-door'); await mixed.getByLabel('Or use the list').selectOption('right-guard'); await toPhotos(mixed);
  await mixed.locator('.damage-row button', { hasText: 'Right front door' }).click(); await add(mixed, wide);
  await mixed.getByRole('button', { name: 'No, it’s the right front guard' }).click(); await mixed.getByText('Moved to your right front guard photos.').waitFor();
  // The customer answers before the check does. Its answer still counts when it agrees on the panel.
  slow = new Promise(resolve => { release = resolve; });
  seenPanel = 'right-front-door'; await add(mixed, wide); await mixed.getByRole('button', { name: 'Yes, both are damaged' }).click(); release(); slow = undefined; await mixed.getByText('We ringed a scratch.').waitFor(); await shot(mixed, '12-mixed');
  await estimate(mixed); await mixed.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.deepEqual(prices.at(-1).map(area => [area.panel, area.photos]).sort(), [['right-front-door', 1], ['right-guard', 1]]);
  // Saying on the car that one repair is really the other joins them: one line, both photos.
  await mixed.goBack(); await mixed.locator('.damage-row button', { hasText: 'Right front guard' }).first().click();
  await mixed.getByRole('button', { name: 'Change panel' }).click(); await sign(mixed, 'Select the correct panel'); await mixed.waitForTimeout(300); await tap(mixed, 'right-front-door');
  await mixed.locator('.panel-photo').nth(1).waitFor(); await estimate(mixed); await mixed.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.deepEqual(prices.at(-1).map(area => [area.panel, area.photos]), [['right-front-door', 2]]);

  // The same picture for two panels that touch: one scratch isn't charged twice unless both are damaged.
  const twin = await open(on.origin); seenPanel = 'right-rear-door';
  for (const panel of ['right-rear-door', 'right-quarter']) await twin.getByLabel('Or use the list').selectOption(panel);
  await toPhotos(twin); await twin.locator('.damage-row button', { hasText: 'Right rear door' }).click(); await add(twin, wide);
  // On a slow signal the photo's answer comes after the customer's: it must not ask about the panel a second time.
  let letGo; const held = new Promise(resolve => { letGo = resolve; }), scan = url => url.pathname === '/api/v1/quoting/photo-scans' && url.searchParams.get('chosen') === 'right-quarter';
  await twin.route(scan, async route => { await held; await route.continue().catch(() => {}); });
  await twin.getByRole('button', { name: 'Next: right rear quarter panel' }).click(); await add(twin, wide);
  await twin.getByRole('heading', { name: 'Are both panels damaged?' }).waitFor(); await shot(twin, '13-both');
  assert.equal(await twin.getByRole('button', { name: 'See my estimate' }).count(), 0);
  await twin.getByRole('button', { name: 'Yes, both are damaged' }).click();
  const late = twin.waitForResponse(response => scan(new URL(response.url()))); letGo(); await late; await twin.waitForTimeout(300);
  assert.equal(await twin.locator('.panel-question').count(), 0); await twin.unroute(scan);
  await estimate(twin); await twin.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.equal(prices.at(-1).length, 2); await twin.goBack();
  await twin.locator('.damage-row button', { hasText: 'Right rear quarter panel' }).first().click();
  await twin.getByRole('button', { name: 'Retake your photo' }).click(); await add(twin, wide);
  await twin.getByRole('button', { name: 'No, only the right rear door' }).click(); await estimate(twin); await twin.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.deepEqual(prices.at(-1).map(area => area.panel), ['right-rear-door']);

  // Not sure of the panel: the photos go to a technician, without an AI price.
  // On a server of its own: each allows one visitor 20 photo checks in ten minutes, and the flows above use them.
  const second = await start(3210, scanning); servers.push(second.server);
  const unsure = await open(second.origin); seenPanel = null; count = prices.length;
  await unsure.getByRole('button', { name: 'I’m not sure which panel' }).click();
  await unsure.getByText('A technician will work it out from your photos.').waitFor(); await shot(unsure, '14-unsure');
  await unsure.goBack(); await sign(unsure, 'A technician will find the panel'); await tap(unsure, 'right-front-door');
  await sign(unsure, 'Right front door selected'); // found it after all, so nothing is left in doubt
  await tap(unsure, 'right-front-door'); await unsure.getByRole('button', { name: 'I’m not sure which panel' }).click();
  await add(unsure, close); await unsure.getByRole('heading', { name: 'Step back for one more photo' }).waitFor();
  assert.equal(scans.at(-1).panel, 'auto');
  // The AI recognises the wider photo: it only asks, and "not sure" stays an answer.
  seenPanel = 'front-whole'; await add(unsure, wide); await unsure.getByRole('heading', { name: 'Is this the front bumper?' }).waitFor(); await shot(unsure, '15-unsure-question');
  assert.equal(await unsure.getByRole('button', { name: 'Continue', exact: true }).count(), 0);
  await unsure.getByRole('button', { name: 'I’m not sure, ask a technician' }).click();
  await unsure.getByRole('button', { name: 'Continue', exact: true }).click();
  await unsure.getByRole('heading', { name: 'A technician will price this' }).waitFor(); await shot(unsure, '16-unsure-result');
  assert.equal(prices.length, count, 'no AI price for a panel in doubt'); assert.equal(await unsure.getByText('$').count(), 0);
  await unsure.route(coverage.pattern, coverage.handler);
  let job, pictures2;
  await unsure.route('**/api/v1/care/guest-requests', async route => {
    const request = route.request(), body = request.postDataBuffer(), headers = { ...request.headers(), origin: second.origin };
    const handle = guestHandler({ enabled: () => true, save: async (_key, payload, _request, photos, areas) => { job = { payload, areas, manifest: JSON.parse(manifestBytes(photos)) }; pictures2 = photos.map(item => item.bytes);
      return { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', stage: 'request_received', created_at: new Date().toISOString() }; } });
    const result = await handle(new Request(request.url(), { method: 'POST', headers, body }));
    return route.fulfill({ status: result.status, json: await result.json() });
  });
  await unsure.getByRole('button', { name: 'Send to technicians' }).click();
  await unsure.getByRole('heading', { name: 'Panel to be confirmed' }).waitFor();
  await unsure.getByLabel('Your car', { exact: true }).fill('Synthetic Mazda 3 2020'); await unsure.getByRole('button', { name: 'Continue', exact: true }).click();
  await unsure.getByLabel('Suburb', { exact: true }).fill('Adelaide'); await unsure.getByLabel('Postcode', { exact: true }).fill('5000'); await unsure.getByRole('button', { name: 'Continue', exact: true }).click();
  await unsure.getByLabel('Name', { exact: true }).fill('Synthetic Tester'); await unsure.getByLabel('Email', { exact: true }).fill('photo-check@example.com'); await unsure.getByLabel('Phone', { exact: true }).fill('0400000000');
  await unsure.getByRole('checkbox').check(); await unsure.getByRole('button', { name: 'Send my request', exact: true }).click();
  await unsure.getByRole('heading', { name: 'Your request is in.', exact: true }).waitFor();
  assert.equal(job.areas, undefined); assert.deepEqual(groupsFromManifest(job.manifest), [{ panel: 'not-sure', views: ['wide', 'close'] }]);

  // Asked for the area on the way: no estimate is promised, because a technician sets the price.
  const lookup = await start(3231, { ...scanning, VEHICLE_LOOKUP: 'practice' }); servers.push(lookup.server);
  const located = await open(lookup.origin); seenPanel = null; await located.route(coverage.pattern, coverage.handler);
  await located.getByRole('button', { name: 'Choose my car by hand' }).click();
  await located.getByRole('button', { name: 'SUV', exact: true }).click(); await located.getByLabel('Colour').selectOption('white'); await located.getByRole('button', { name: 'Choose the damage' }).click();
  await located.getByRole('button', { name: 'I’m not sure which panel' }).click();
  await add(located, wide); await located.getByRole('button', { name: 'Continue with the photo I have' }).click(); await located.getByRole('button', { name: 'Continue', exact: true }).click();
  await located.getByText('We’ll check we cover your area.', { exact: true }).waitFor(); assert.equal(await located.getByRole('button', { name: 'See my estimate' }).count(), 0);
  await located.getByLabel('Suburb', { exact: true }).fill('Adelaide'); await located.getByLabel('Postcode', { exact: true }).fill('5000'); await located.getByRole('button', { name: 'Continue', exact: true }).click();
  await located.getByRole('heading', { name: 'A technician will price this' }).waitFor();

  // The technician sees both photos under one repair and sets the price.
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const profile = { expert_id: account, business_name: 'Test repairer', description: 'Repair shop', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const invited = { id, kind: 'guest', vehicle: 'Synthetic Mazda 3', service: 'repair', description: job.payload.description, postcode: '5000', state: 'review', access: 'invited', created_at: new Date().toISOString(), appointment: null, contact: null };
  const technician = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  technician.setDefaultTimeout(10000);
  await technician.route(/\/api\/v1\/technician\/jobs(?:\/|$)/, route => {
    const path = new URL(route.request().url()).pathname, headers = { 'X-Skycar-Account': account };
    if (path.endsWith('/jobs')) return route.fulfill({ headers, json: { data: { profile, jobs: [invited], has_more: false, requests: [{ id, scope: `Work as requested: ${invited.description}`, quote: null, estimate: null }] } } });
    if (path.endsWith(id)) return route.fulfill({ headers, json: { data: { profile, job: { ...invited, photos: [1, 2] }, photo_groups: groupsFromManifest(job.manifest) } } });
    return route.fulfill({ headers, contentType: 'image/jpeg', body: Buffer.from(pictures2[Number(path.split('/').at(-1)) - 1]) });
  });
  await technician.goto(`${second.origin}/technician/jobs`);
  await technician.getByRole('link', { name: /Synthetic Mazda 3.*Set price/ }).click(); await technician.getByText('Panel to be confirmed', { exact: false }).waitFor();
  await technician.waitForFunction(() => [...document.querySelectorAll('.request-photos img')].filter(image => image.naturalWidth > 0).length === 2); await shot(technician, '17-technician');
  assert.equal(await technician.getByRole('button', { name: /^Approve/ }).count(), 0, 'nothing to approve: the technician sets the price');

  // Saying yes to what the AI recognised brings the price back, and so does choosing the panel on the car.
  const found = await open(second.origin); seenPanel = 'right-front-door';
  await found.getByRole('button', { name: 'I’m not sure which panel' }).click(); await add(found, wide);
  await found.getByRole('button', { name: 'Yes, it’s the right front door' }).click(); await estimate(found);
  await found.getByRole('heading', { name: 'Your repair estimate' }).waitFor(); assert.equal(prices.at(-1)[0].panel, 'right-front-door'); assert.ok(prices.at(-1)[0].seen.length);
  // With one panel in doubt the other one isn't priced alone either.
  await found.goBack(); await found.getByRole('button', { name: 'Change panel' }).click(); await found.getByRole('button', { name: 'I’m not sure which panel' }).click();
  await found.getByRole('button', { name: 'Add another panel' }).click(); await found.getByLabel('Or use the list').selectOption('left-rear-door'); await toPhotos(found);
  seenPanel = 'left-rear-door'; await add(found, close); count = prices.length; await found.getByRole('button', { name: 'Continue', exact: true }).click();
  await found.getByRole('heading', { name: 'A technician will price this' }).waitFor(); assert.equal(prices.length, count); await shot(found, '18-two');
  await found.goBack(); await found.locator('.damage-row button', { hasText: 'Panel to be confirmed' }).first().click(); await found.getByRole('button', { name: 'Choose the panel' }).click();
  await found.waitForTimeout(300); await tap(found, 'right-front-door'); await estimate(found); await found.getByRole('heading', { name: 'Your repair estimate' }).waitFor();
  assert.deepEqual(prices.at(-1).map(area => area.panel).sort(), ['left-rear-door', 'right-front-door']);

  // A panel chosen from the list before the page's code has arrived still counts.
  const hasty = await browser.newPage({ viewport: { width: 390, height: 844 } }); await hasty.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  const scripts = []; let onHold = true; await hasty.route('**/_next/static/**/*.js*', route => onHold ? scripts.push(route) : route.continue());
  await hasty.goto(`${on.origin}/care/quote`, { waitUntil: 'commit' }); await hasty.getByLabel('Or use the list').selectOption('left-rear-door'); assert.ok(scripts.length, 'the page is not ready yet');
  onHold = false; for (const route of scripts) await route.continue(); await sign(hasty, 'Left rear door selected'); await hasty.close();

  // A phone with a weak signal: it says the car is loading, and the list works meanwhile.
  const weak = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await weak.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  let blocked = true; const waiting = [];
  await weak.route('**/images/quote-car-*', route => blocked ? waiting.push(route) : route.continue());
  await weak.goto(`${on.origin}/care/quote`, { waitUntil: 'commit' });
  await weak.getByText('Loading your car…').waitFor(); assert.equal(await weak.locator('.tap-finger').count(), 0); await shot(weak, '10-loading');
  await weak.getByLabel('Or use the list').selectOption('left-rear-door'); await sign(weak, 'Left rear door selected');
  blocked = false; for (const route of waiting) await route.abort(); // the signal drops, then comes back
  await weak.getByText('The picture is slow to load.').waitFor();
  await weak.waitForFunction(() => !document.querySelector('.ev-loading'));

  // Switched off: nothing is sent and the screen and privacy page make no mention of it.
  const quiet = await open(off.origin);
  const requests = []; quiet.on('request', request => requests.push(request.url()));
  await quiet.getByLabel('Panel or area').selectOption('front-right-bumper'); await quiet.locator('.photo-box').click();
  assert.equal(await quiet.locator('.scan-notice').count(), 0); await add(quiet, close);
  await quiet.getByRole('button', { name: /^Remove photo:/ }).waitFor();
  await quiet.getByText('Your photos stay on this device for the estimate.').waitFor();
  assert.equal(await quiet.locator('.photo-check').count(), 0);
  assert.ok(!requests.some(url => url.includes('photo-scans')));
  assert.doesNotMatch(await (await fetch(`${off.origin}/privacy`)).text(), /Anthropic/);
  console.log('PASS: damage is ringed on the photo when checks are on, and photos stay on the device when they are off');
} finally { if (browser) await browser.close(); for (const server of servers) server.kill('SIGTERM'); service.close(); }
