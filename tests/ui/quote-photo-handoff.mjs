// The quote screen's photos go with the request, so the customer adds them once. Synthetic fixtures only.
import assert from 'node:assert/strict';
import { guestHandler } from '../../src/server/care/guest-http.mjs';
import { manifestBytes } from '../../src/server/care/guest-photos.mjs';
import { groupsFromManifest } from '../../src/domain/quoting/repair-photos.ts';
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
  let sent, manifest;
  await page.route('**/api/v1/care/guest-requests', async route => {
    const request = route.request();
    const data = await new Response(request.postDataBuffer(), { headers: { 'content-type': request.headers()['content-type'] } }).formData();
    sent = { details: JSON.parse(data.get('details')), photos: data.getAll('photos') };
    const handle = guestHandler({enabled:() => true, save:async (_key,_payload,_req,photos) => {
      manifest = JSON.parse(manifestBytes(photos));
      return {id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',stage:'request_received',created_at:new Date().toISOString()};
    }});
    const result = await handle(new Request(request.url(),{method:'POST',headers:{...request.headers(),origin},body:request.postDataBuffer()}));
    return route.fulfill({status:result.status,json:await result.json()});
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
  await panel.selectOption('right-front-door'); await add('red');
  await page.getByText('Your photo is ready.').waitFor(); // one clear photo is enough
  await panel.selectOption('left-front-door'); await add('lime'); await add('cyan');
  await panel.selectOption('bonnet'); await add('blue');
  await panel.selectOption('rear-whole'); await add('black'); await add('white');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('button', { name: 'Send to technicians' }).click();

  await page.getByRole('region', {name:'Your repair photos'}).getByRole('img').nth(5).waitFor();
  await page.getByLabel('Your car', { exact: true }).fill('Synthetic Mazda 3 2020');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Suburb', { exact: true }).fill('Adelaide');
  await page.getByLabel('Postcode', { exact: true }).fill('5000');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Synthetic Tester');
  await page.getByLabel('Email', { exact: true }).fill('photo-handoff@example.com');
  await page.getByLabel('Phone', { exact: true }).fill('0400000000');
  await page.getByRole('checkbox').check();
  // Every photo is on the screen before the request can be sent.
  const summary = page.getByRole('region', { name: 'Request summary' });
  await summary.getByText('✓ 6 photos are ready to send').waitFor();
  assert.equal(await summary.locator('img').evaluateAll(images => images.filter(image => image.naturalWidth > 0).length), 6);
  if (process.env.EVIDENCE) await summary.screenshot({ path: `${process.env.EVIDENCE}-ready-to-send.png` });
  await page.getByRole('button', { name: 'Send my request', exact: true }).click();
  await page.getByRole('heading', { name: 'Your request is in.', exact: true }).waitFor();

  assert.equal(sent.details.estimate_areas.length, 4);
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
  assert.deepEqual(colours, ['1200,1,0,0','1200,0,1,0','1200,0,1,1','1200,0,0,1','1200,0,0,0','1200,1,1,1'], 'one or two photos of each panel, in panel order');

  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',account='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const profile={expert_id:account,business_name:'Test repairer',description:'Repair shop',services:['repair'],postcodes:['5000'],insurance_valid_until:'2030-12-31'};
  const job={id,kind:'guest',vehicle:'Synthetic Mazda 3',service:'repair',description:'Four panel repairs',postcode:'5000',state:'review',access:'invited',created_at:new Date().toISOString(),appointment:null,contact:null};
  const request={id,scope:'Repair four panels',quote:null,estimate:null};
  const tech=await browser.newPage({viewport:{width:390,height:844}});
  await tech.route(/\/api\/v1\/technician\/jobs(?:\/|$)/,async route => {
    const path=new URL(route.request().url()).pathname;
    const headers={'X-Skycar-Account':account};
    if(path.endsWith('/jobs')) return route.fulfill({headers,json:{data:{profile,jobs:[job],has_more:false,requests:[request]}}});
    if(path.endsWith(id)) return route.fulfill({headers,json:{data:{profile,job:{...job,photos:manifest.map(p=>p.slot)},photo_groups:groupsFromManifest(manifest)}}});
    const slot=Number(path.split('/').at(-1));
    if(sent.photos[slot-1]) return route.fulfill({headers,contentType:'image/jpeg',body:Buffer.from(await sent.photos[slot-1].arrayBuffer())});
    return route.fulfill({status:404});
  });
  await tech.goto(origin+'/technician/jobs');
  await tech.getByRole('link', {name:/Synthetic Mazda 3/}).click();
  const strip = tech.getByRole('group', {name:'Customer’s photos'}), pictures = strip.locator('img');
  await pictures.nth(5).waitFor({state:'attached'});
  await tech.waitForFunction(()=>[...document.querySelectorAll('.request-photos img')].filter(image=>image.naturalWidth>0).length===6);
  // Every photo says which repair it belongs to.
  const captions = [];
  for (let index = 0; index < 6; index++) {
    await strip.evaluate((box, at) => { box.scrollTo({left:at * (box.clientWidth + 10), behavior:'instant'}); }, index);
    await tech.getByText(`Photo ${index + 1} of 6`, {exact:false}).waitFor(); captions.push(await tech.locator('.request-count').innerText());
  }
  assert.equal(new Set(captions.map(text => text.split(' · ')[1].split(', ')[0])).size, 4, captions.join('\n'));
  assert.equal(captions.filter(text => text.includes('close-up')).length, 2);
  assert.equal(captions.filter(text => text.includes('damage photo')).length, 2, 'a single photo is not called a whole panel');
  await tech.close();
  // A reload loses the photos held in memory: the form says so instead of sending none silently.
  await page.goto(`${origin}/care/request?service=repair&from=quote`);
  await page.getByText('Your repair photos are missing.', {exact:false}).waitFor();
  assert.deepEqual(pageErrors, []);
  console.log('PASS: four repairs with one or two photos reach guest intake intact; missing photos require recovery');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
