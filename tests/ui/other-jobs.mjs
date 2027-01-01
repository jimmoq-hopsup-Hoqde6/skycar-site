// "Something else": a customer without a car sends a photo and a description, and a technician sets a price (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3299', shots = process.env.OTHER_JOBS_SHOTS;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3299'], { stdio: 'ignore', env: { ...process.env, VEHICLE_LOOKUP: 'practice' } });
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const photo = { name: 'photo.png', mimeType: 'image/png', buffer: await readFile(process.env.OTHER_JOBS_PHOTO || 'tests/local-api/synthetic.png') };
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  const errors = [], open = async () => { const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message)); return page; };
  const shot = async (page, name) => {
    for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name}: ${width}`); }
    if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); }
  };

  // ---- Customer ----
  const page = await open(); let sent;
  const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
  await page.route('**/api/v1/care/guest-requests', async route => {
    const request = route.request();
    sent = await new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } }).formData();
    return route.fulfill({ status: 201, json: { data: { id, stage: 'request_received', created_at: new Date().toISOString() } } });
  });
  await page.goto(origin); await page.getByRole('link', { name: 'Something else' }).waitFor();
  await page.goto(`${origin}/care/start`); await shot(page, '1-choose');
  await page.getByRole('link', { name: /Something else/ }).click();
  await page.getByRole('heading', { name: 'Show us what needs doing.' }).waitFor();
  assert.equal(await page.getByRole('radio', { name: /^(Repair|Cleaning)/ }).count(), 0, 'no choice of repair or cleaning');
  await page.getByLabel('What is it?', { exact: true }).fill('Caravan');
  await page.getByLabel('Describe the job', { exact: true }).fill('A 30 cm scratch along the left side, white paint.');
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await next.click();
  await page.getByText('Please add at least one photo', { exact: false }).waitFor();
  assert.equal(await page.getByLabel('Suburb', { exact: true }).isVisible(), false);
  await page.getByLabel('Add photos', { exact: true }).setInputFiles(photo);
  await page.getByRole('button', { name: 'Remove photo 1' }).waitFor();
  assert.equal(await page.getByText('Please add at least one photo', { exact: false }).count(), 0);
  await page.getByText('✓ Added', { exact: true }).waitFor();
  // One photo can't be read: the good one chosen with it stays, and nothing goes on until the bad one is dealt with.
  const add = page.getByLabel('Add photos', { exact: true });
  await add.setInputFiles([{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') }, { ...photo, name: 'second.png' }]);
  await page.getByText('This photo can’t be shown, so it wasn’t added.').waitFor();
  await page.getByRole('button', { name: 'Remove photo 2' }).waitFor();
  await page.getByText('✓ Added', { exact: true }).nth(1).waitFor(); // Shown once the picture itself is drawn.
  assert.equal(await page.getByText('✓ Added', { exact: true }).count(), 2);
  assert.equal(await next.isDisabled(), true, 'a failed photo holds the request');
  await shot(page, '2a-photo-failed');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.getByText('This photo can’t be shown, so it wasn’t added.').waitFor();
  // The same photo works on a second try.
  await page.evaluate(() => { const real = window.createImageBitmap; window.createImageBitmap = async () => { window.createImageBitmap = real; const canvas = document.createElement('canvas'); canvas.width = canvas.height = 400; canvas.getContext('2d').fillRect(0, 0, 200, 300); return real(canvas); }; });
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.getByRole('button', { name: 'Remove photo 3' }).waitFor();
  assert.equal(await next.isDisabled(), false);
  // A photo that never finishes loading can be removed, and the next one still gets in.
  await page.evaluate(() => { const real = window.createImageBitmap; window.createImageBitmap = () => { window.createImageBitmap = real; return new Promise(() => {}); }; });
  await add.setInputFiles([{ ...photo, name: 'stuck.png' }, { ...photo, name: 'after.png' }]);
  await page.getByText('Adding photo…', { exact: true }).first().waitFor();
  assert.equal(await next.isDisabled(), true, 'nothing goes on while a photo is being added');
  await page.getByRole('button', { name: 'Remove', exact: true }).first().click();
  await page.getByRole('button', { name: 'Remove photo 4' }).waitFor();
  assert.equal(await page.getByText('Adding photo…', { exact: true }).count(), 0);
  // A kind of file that can't be used says which kinds can.
  await add.setInputFiles({ name: 'camera.heic', mimeType: 'image/heic', buffer: Buffer.alloc(300) });
  await page.getByText('Export HEIC photos as JPEG first.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Try again', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  for (const n of [4, 3, 2]) await page.getByRole('button', { name: `Remove photo ${n}` }).click();
  await page.getByRole('button', { name: 'Remove photo 2' }).waitFor({ state: 'detached' });
  assert.equal(await next.isDisabled(), false);
  // Large, detailed photos: ten of them have to be made smaller to fit in one upload.
  const heavy = await page.evaluate(() => Array.from({ length: 9 }, (_, n) => {
    const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 900;
    const context = canvas.getContext('2d'), image = context.createImageData(1200, 900);
    for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.random() * 160 + n * 8;
    context.putImageData(image, 0, 0); return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }));
  const files = heavy.map((data, n) => ({ name: `side-${n}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') }));
  await page.getByLabel('Add photos', { exact: true }).setInputFiles([...files, files[0]]);
  await page.getByText('Choose up to ten photos.', { exact: false }).waitFor();
  await page.getByLabel('Add photos', { exact: true }).setInputFiles(files);
  await page.getByRole('button', { name: 'Remove photo 10' }).waitFor({ timeout: 60000 });
  assert.equal(await page.getByLabel('Add photos', { exact: true }).isDisabled(), true);
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent.startsWith('Continue') && !button.disabled), null, { timeout: 60000 });
  // The last picture is drawn a moment after it is made smaller. The last step checks again that all of them show.
  await page.getByText('✓ Added', { exact: true }).nth(9).waitFor();
  assert.equal(await page.getByText('✓ Added', { exact: true }).count(), 10, 'every photo is shown');
  await shot(page, '2-photo-and-description');
  await next.click();
  await page.getByRole('heading', { name: 'Where is it?' }).waitFor();
  await page.getByLabel('Suburb', { exact: true }).fill('Adelaide'); await page.getByLabel('Postcode', { exact: true }).fill('5000'); await next.click();
  await page.getByLabel('Name', { exact: true }).fill('Synthetic Tester'); await page.getByLabel('Email', { exact: true }).fill('fixture@example.com'); await page.getByLabel('Phone', { exact: true }).fill('0400 000 000');
  await page.getByRole('checkbox').check(); await shot(page, '3-contact');
  await page.getByRole('button', { name: 'Send my request', exact: true }).click();
  await page.getByRole('heading', { name: 'Your request is in.' }).waitFor(); await shot(page, '4-sent');
  const body = JSON.parse(sent.get('details'));
  assert.equal(body.other, 'yes'); assert.equal(body.service, 'repair'); assert.equal(body.vehicle, 'Caravan'); 
  const uploaded = sent.getAll('photos'), size = uploaded.reduce((sum, file) => sum + file.size, 0);
  assert.equal(uploaded.length, 10); assert.ok(size <= 2_450_000, `all photos together: ${size}`);
  const seen = await Promise.all(uploaded.map(async file => createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex')));
  assert.equal(new Set(seen).size, 10, 'ten different photos');
  // An old address of the car form opens "How can we help?", which points here too.
  await page.goto(`${origin}/care/request`); await page.waitForURL('**/care/start'); await page.getByRole('link', { name: 'Something else' }).click(); await page.getByLabel('What is it?', { exact: true }).waitFor();

  // ---- Technician ----
  const tech = await open(), headers = { 'X-Skycar-Account': account }; let types = ['paint'], command;
  const profile = { expert_id: expert, business_name: 'Synthetic Paint Repair', description: 'Mobile paint repairs.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const job = { id, kind: 'guest', vehicle: 'Caravan', service: 'repair', description: 'A 30 cm scratch along the left side, white paint.', postcode: '5000', state: 'review', access: 'invited', created_at: new Date().toISOString(), appointment: null, contact: null };
  await tech.route('**/api/v1/technician/job-types', route => { if (route.request().method() === 'PUT') types = route.request().postDataJSON().job_types; return route.fulfill({ headers, json: { data: { services: ['repair'], job_types: types } } }); });
  await tech.route('**/api/v1/technician/travel', route => route.fulfill({ headers, json: { data: { base_postcode: '5000', travel_km: 25, postcodes: 1, in_reach: 1, distances: [0], sharing: false, located_at: null } } }));
  await tech.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { has_more: false, profile, jobs: [job], requests: [{ id, estimate: null, scope: `Work as requested: ${job.description}`, quote: null }] } } }));
  await tech.route(`**/api/v1/technician/jobs/${id}`, route => {
    if (route.request().method() === 'POST') { command = route.request().postDataJSON(); return route.fulfill({ headers, json: { data: { id, action: 'quote', status: 'recorded' } } }); }
    return route.fulfill({ headers, json: { data: { profile, job: { ...job, photos: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, own_quotes: [], estimate: null } } });
  });
  await tech.route(`**/api/v1/technician/jobs/${id}/photos/*`, route => route.fulfill({ headers, contentType: 'image/png', body: photo.buffer }));
  await tech.goto(`${origin}/technician/filters`);
  await tech.getByText('Change', { exact: true }).first().click().catch(() => {});
  const box = tech.getByRole('checkbox', { name: /Anything that isn’t a car/ });
  await box.waitFor(); assert.equal(await box.isChecked(), false); await box.check(); await shot(tech, '5-technician-ticks');
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByRole('link', { name: /Caravan.*Set price/ }).click(); await tech.getByRole('heading', { name: 'Caravan' }).waitFor();
  await tech.getByText('No AI estimate for this one, so you set the price.').waitFor();
  await tech.getByRole('img', { name: 'Request photo 10' }).waitFor();
  assert.equal(await tech.getByRole('img', { name: /^Request photo/ }).count(), 10, 'the technician sees every photo');
  const price = tech.getByRole('button', { name: 'Set your price' });
  await price.scrollIntoViewIfNeeded(); await price.click();
  await tech.getByLabel('Your price before GST, in dollars').fill('480'); await shot(tech, '6-technician-price');
  await tech.getByRole('button', { name: 'Send $480' }).click();
  await tech.waitForTimeout(500);
  assert.equal(command.action, 'quote'); assert.equal(command.payload.total_price_cents, 48000);
  assert.deepEqual(errors, []);
  console.log('PASS: a job that isn’t a car, from the first screen to a technician’s price');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
