// The quote screen's photos go with the request, so the customer adds them once. Synthetic fixtures only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3207';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3207'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    try { ready = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok; } catch {}
    if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/api/v1/quoting/estimates', route => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'No estimate right now.' } } }));
  const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
  let sent;
  await page.route('**/api/v1/care/guest-requests', async route => {
    const request = route.request();
    const data = await new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } }).formData();
    sent = { details: JSON.parse(data.get('details')), photos: data.getAll('photos') };
    return route.fulfill({ status: 201, json: { data: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', stage: 'request_received', created_at: new Date().toISOString() } } });
  });

  await page.goto(`${origin}/care/quote`);
  // One solid colour per photo, so the test can tell which photos arrived.
  const photo = async colour => Buffer.from((await page.evaluate(fill => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 1200;
    const context = canvas.getContext('2d'); context.fillStyle = fill; context.fillRect(0, 0, 1600, 1200);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  }, colour)), 'base64');
  const panel = page.locator('label', { hasText: 'Panel or area' }).locator('select');
  const add = async colour => {
    const input = page.locator('.cam-library input');
    if (!await input.count()) await page.locator('.photo-box').click();
    const before = await page.getByRole('button', { name: /^Remove photo:/ }).count();
    await input.setInputFiles({ name: `${colour}.jpg`, mimeType: 'image/jpeg', buffer: await photo(colour) });
    await page.waitForFunction(count => document.querySelectorAll('[aria-label^="Remove photo:"]').length > count, before);
  };
  await panel.selectOption('right-front-door'); await add('red'); await add('yellow');
  await panel.selectOption('left-front-door'); await add('lime');
  await panel.selectOption('bonnet'); await add('blue');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Send to technicians' }).click();

  await page.getByRole('button', { name: 'Remove photo 3' }).waitFor();
  await page.getByText('we chose 3 of your 4').waitFor();
  if (process.env.EVIDENCE) await page.locator('.damage-photos').screenshot({ path: process.env.EVIDENCE });
  await page.getByLabel('Your car', { exact: true }).fill('Synthetic Mazda 3 2020');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Suburb', { exact: true }).fill('Adelaide');
  await page.getByLabel('Postcode', { exact: true }).fill('5000');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Synthetic Tester');
  await page.getByLabel('Email', { exact: true }).fill('photo-handoff@example.com');
  await page.getByLabel('Phone', { exact: true }).fill('0400000000');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Send my request', exact: true }).click();
  await page.getByRole('heading', { name: 'Your request is in.', exact: true }).waitFor();

  assert.equal(sent.details.estimate_areas.length, 3);
  const colours = [];
  for (const file of sent.photos) {
    assert.equal(file.type, 'image/jpeg'); assert.ok(file.size <= 900000);
    colours.push(await page.evaluate(async data => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
      const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext('2d'); context.drawImage(bitmap, 0, 0);
      return [bitmap.width, ...[...context.getImageData(5, 5, 1, 1).data].slice(0, 3).map(value => (value > 127 ? 1 : 0))].join();
    }, Buffer.from(await file.arrayBuffer()).toString('base64')));
  }
  assert.deepEqual(colours, ['1200,1,0,0', '1200,0,1,0', '1200,0,0,1'], 'one photo from each damaged area');

  // A reload loses the photos held in memory: the form says so instead of sending none silently.
  await page.goto(`${origin}/care/request?service=repair&from=quote`);
  await page.getByText('couldn’t be brought across').waitFor();
  assert.deepEqual(pageErrors, []);
  console.log('PASS: quote photos reach the request once, one per area, with a clear note when some are left out');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
