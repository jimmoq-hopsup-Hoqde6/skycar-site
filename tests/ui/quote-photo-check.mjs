// A photo added on the quote screen is checked straight away and the damage is ringed on it. The quoting service is a
// stand-in on this computer, so no photo leaves it and no AI is used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { coverageRoute } from './support/coverage-fixture.mjs';
import { savePhotoChecks } from '../../src/server/quoting/photo-checks.ts';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

const mark = (ring, extra = {}) => ({ ring, kind: 'scratch', size: '5_to_15cm', paint: 'surface_only', place: 'flat', sure: true, similar: { jobs: 0, low_cents: null, high_cents: null }, ...extra });
const answers = {
  auto: {status:"none_found", marks:[], detected_panel:"left-front-door"},
  'front-right-bumper': { status: 'found', retake_reason: null, marks: [mark({ cx: 0.18, cy: 0.16, rx: 0.14, ry: 0.1 }, { similar: { jobs: 4, low_cents: 38000, high_cents: 50000 } })] },
  'left-front-door': { status: 'retake', retake_reason: 'too_dark', marks: [] },
};
let slow; // set to hold a photo check back
const scans = [], prices = [];
const service = createServer(async (request, response) => {
  const chunks = []; for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  if (request.url === '/v1/estimates') {
    prices.push(body.areas);
    const line = { panel: 'front-right-bumper', label: 'Front right bumper corner', low_cents: 38200, high_cents: 43200, note: 'Priced from the damage in the photo.' };
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'estimated', currency: 'AUD', low_cents: 38200, high_cents: 43200, pricing_version: 'test', lines: [line] }));
  }
  if (request.url !== '/v1/photos/scan') return response.writeHead(503).end();
  await slow;
  scans.push({ ...body, key: request.headers.authorization });
  const answer = body.image === scans.find(scan => scan.panel === body.panel)?.image ? answers[body.panel] : {status:'none_found',marks:[]};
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
  const on = await start(3208, { QUOTING_SERVICE_URL: `http://127.0.0.1:${service.address().port}`, QUOTING_SERVICE_KEY: 'test-key', QUOTING_PHOTO_SCAN: 'on' }); servers.push(on.server);
  const off = await start(3209, { QUOTING_PHOTO_SCAN: '' }); servers.push(off.server);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const open = async origin => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(10000);
    await page.goto(`${origin}/care/quote`);
    const manual = page.getByRole('button', {name:'Choose on the car instead'});
    if (await manual.count()) await manual.click();
    return page;
  };
  const addClose = async page => {
    await page.locator('.photo-box').click();
    await page.locator('.cam-library input').setInputFiles('public/images/quote-car-front.webp');
  };
  const add = async (page, panel) => {
    await page.locator('label', { hasText: 'Panel or area' }).locator('select').selectOption(panel);
    await page.locator('.photo-box').click();
    const notice = await page.locator('.scan-notice').count();
    await page.locator('.cam-library input').setInputFiles('public/images/quote-sample-scratch.webp');
    return notice;
  };

  const page = await open(on.origin);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  assert.equal(await add(page, 'front-right-bumper'), 1, 'the customer is told before a photo is sent');
  await page.getByText('We ringed a scratch. It’s similar to 4 past repairs.').waitFor();
  const [photo, ring] = await Promise.all(['.ringed img', '.ringed .ring'].map(part => page.locator(part).boundingBox()));
  const near = (actual, wanted) => assert.ok(Math.abs(actual - wanted) < 5, `${actual} should be near ${wanted}`);
  near(ring.x + ring.width / 2, photo.x + photo.width * 0.18); near(ring.y + ring.height / 2, photo.y + photo.height * 0.16);
  near(ring.width, photo.width * 0.28); near(ring.height, photo.height * 0.2);
  if (process.env.EVIDENCE) await page.locator('.guide').screenshot({ path: `${process.env.EVIDENCE}-ring.png` });
  await add(page, 'left-front-door'); await page.getByText('This photo looks dark.').waitFor();
  await add(page, 'bonnet'); await page.getByText('We couldn’t check this photo.').waitFor();
  assert.deepEqual(scans.map(scan => scan.panel), ['front-right-bumper', 'left-front-door', 'bonnet']);
  assert.equal(scans[0].key, 'Bearer test-key');
  assert.deepEqual([...Buffer.from(scans[0].image, 'base64').subarray(0, 3)], [255, 216, 255]);

  for (const panel of ['front-right-bumper','left-front-door','bonnet']) {
    await page.getByLabel('Panel or area').selectOption(panel); await addClose(page);
  }
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { name: 'Damage we found in your photos' }).waitFor();
  assert.equal(await page.locator('.ringed').count(), 1, 'only photos with damage found are shown again');
  await page.getByText('Priced from the damage in the photo.').waitFor();
  assert.deepEqual(prices[0].map(area => [area.panel, area.seen]), [['front-right-bumper', [{ kind: 'scratch', size: '5_to_15cm', paint: 'surface_only' }]], ['left-front-door', undefined], ['bonnet', undefined]]);
  assert.ok(!JSON.stringify(prices).includes('checks'), 'the sealed value stays inside Skycar');
  if (process.env.EVIDENCE) await page.screenshot({ path: `${process.env.EVIDENCE}-estimate.png`, fullPage: true });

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
  await page.getByRole('region', {name:'Your repair photos'}).getByRole('img').nth(5).waitFor();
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
  assert.equal(sent.details.photo_checks.length, 1);
  assert.equal(saved.length > 0 && saved[0].slot, 1); assert.equal(saved[0].panel, 'front-right-bumper'); assert.equal(saved[0].marks[0].similar.high_cents, 50000);
  assert.deepEqual(errors, []);
  assert.match(await (await fetch(`${on.origin}/privacy`)).text(), /Anthropic/);

  // A photo check that is still running when the customer continues is waited for, and its damage reaches the price.
  const early = await open(on.origin);
  let release; slow = new Promise(resolve => { release = resolve; });
  await add(early, 'front-right-bumper');
  await early.getByText('Looking for the damage…').waitFor();
  await addClose(early);
  await early.getByRole('button', { name: 'Continue', exact: true }).click();
  await early.waitForTimeout(3200); assert.equal(prices.length, 1, 'the price waits for the photo check');
  release(); await early.getByText('Priced from the damage in the photo.').waitFor();
  assert.equal(prices[1][0].seen.length, 1);

  // Switched off: nothing is sent and the screen and privacy page make no mention of it.
  const quiet = await open(off.origin);
  const requests = []; quiet.on('request', request => requests.push(request.url()));
  assert.equal(await add(quiet, 'front-right-bumper'), 0);
  await quiet.getByRole('button', { name: /^Remove photo:/ }).waitFor();
  await quiet.getByText('Your photos stay on this device for the estimate.').waitFor();
  assert.equal(await quiet.locator('.photo-check').count(), 0);
  assert.ok(!requests.some(url => url.includes('photo-scans')));
  assert.doesNotMatch(await (await fetch(`${off.origin}/privacy`)).text(), /Anthropic/);
  // Simulate the photo reader while exercising the real HTTP contract, camera UI and estimate.
  const camera = await browser.newPage({viewport:{width:390,height:844}});
  await camera.goto(on.origin + '/care/quote');
  await camera.getByLabel('Use existing photo').setInputFiles('public/images/quote-car-front.webp');
  const detectedPanel = camera.getByLabel('Panel · change if needed');
  await detectedPanel.waitFor();
  assert.equal(await detectedPanel.inputValue(),'left-front-door');
  await camera.getByLabel('Use existing photo').setInputFiles('public/images/quote-sample-scratch.webp');
  await camera.getByRole('button',{name:'See my estimate'}).waitFor();
  const originals = await camera.locator('.repair-pair img').evaluateAll(images=>images.map(i=>i.src));
  await detectedPanel.selectOption('right-front-door');
  assert.deepEqual(await camera.locator('.repair-pair img').evaluateAll(images=>images.map(i=>i.src)),originals);
  await camera.getByRole('img',{name:'Right front door highlighted on your car'}).waitFor();
  await camera.getByRole('button',{name:'See my estimate'}).click();
  await camera.getByRole('heading',{name:'Your repair estimate'}).waitFor();
  assert.equal(prices.at(-1)[0].panel,'right-front-door');
  assert.equal(prices.at(-1)[0].photos,2);
  await camera.close();
  console.log('PASS: damage is ringed on the photo when checks are on, and photos stay on the device when they are off');
} finally { if (browser) await browser.close(); for (const server of servers) server.kill('SIGTERM'); service.close(); }
