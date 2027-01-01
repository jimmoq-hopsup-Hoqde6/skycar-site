// Technicians see the AI's rings on the request photos when pricing a job. Mocked API and a drawn photo only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3210', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3210'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) {
    try { ready = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok; } catch {}
    if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'test server must start');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));

  const mark = (ring, extra = {}) => ({ ring, kind: 'scratch', size: '5_to_15cm', paint: 'surface_only', place: 'flat', sure: true, similar: { jobs: 4, low_cents: 38000, high_cents: 50000 }, ...extra });
  let checks = [{ slot: 1, label: 'Left guard', marks: [mark({ cx: 0.3, cy: 0.4, rx: 0.12, ry: 0.15 }), mark({ cx: 0.75, cy: 0.6, rx: 0.1, ry: 0.1 }, { kind: 'dent', sure: false, similar: { jobs: 1, low_cents: null, high_cents: null } })] }];
  const now = new Date().toISOString();
  const detail = () => ({
    profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Panel Care', description: 'Synthetic repairer', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' },
    job: { id, kind: 'guest', vehicle: 'Synthetic Mazda 3 2020', service: 'repair', description: 'Scratch on the left guard', postcode: '5000', state: 'review', access: 'invited', created_at: now, appointment: null, contact: null, photos: [1, 2] },
    own_quotes: [], completion_photos: [], estimate: null, photo_checks: checks,
  });
  let photo, lost = false;
  await page.route(/\/api\/v1\/technician\/jobs\/.*$/, route => route.request().url().includes('/photos/')
    ? lost ? route.abort('failed') : route.fulfill({ body: photo, contentType: 'image/jpeg', headers: { 'X-Skycar-Account': account } })
    : route.fulfill({ json: { data: detail() }, headers: { 'X-Skycar-Account': account } }));
  // Past the opening door, as on a second page view; tests/ui/opening.mjs covers the door itself.
  await page.addInitScript(() => sessionStorage.setItem("skycar-opening", "1"));
  await page.goto(origin);
  photo = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 800; canvas.height = 600;
    const context = canvas.getContext('2d'); context.fillStyle = '#5b7f95'; context.fillRect(0, 0, 800, 600);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  }), 'base64');

  await page.goto(`${origin}/technician/jobs/${id}`);
  await page.getByText('AI photo check · Left guard').waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.technician-photos img')].every(image => image.naturalWidth > 0));
  assert.equal(await page.locator('.technician-photos img').count(), 2);
  assert.equal(await page.locator('.ringed').count(), 1, 'only the checked photo has rings');
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const image = await page.locator('.ringed img').boundingBox();
    assert.ok(Math.abs(image.width / image.height - 4 / 3) < 0.02, 'the photo keeps its shape, so the rings land on the damage');
    for (const [index, [cx, cy]] of [[0.3, 0.4], [0.75, 0.6]].entries()) {
      const ring = await page.locator('.ringed .ring').nth(index).boundingBox();
      assert.ok(Math.abs(ring.x + ring.width / 2 - image.x - image.width * cx) < 4 && Math.abs(ring.y + ring.height / 2 - image.y - image.height * cy) < 4, `ring ${index + 1} is in place at ${width}`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.getByText('Scratch, 5 to 15 cm, surface only. 4 similar past repairs: $380').waitFor();
  assert.match(await page.locator('.technician-photos li').nth(1).innerText(), /^Possible .*dent, 5 to 15 cm, surface only$/);
  await page.getByText('check each photo yourself').waitFor();
  await page.getByRole('button', { name: 'Set your price' }).click();
  assert.equal(await page.getByLabel('Your price before GST, in dollars').inputValue(), '', 'the photo check never fills in a price');
  if (process.env.EVIDENCE) { await page.setViewportSize({ width: 390, height: 844 }); await page.locator('.technician-panel', { hasText: 'Customer’s photos' }).screenshot({ path: process.env.EVIDENCE }); }

  // A tap fills the screen with the photo, rings included; a second tap zooms in on that spot.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open request photo 1 large' }).click();
  const large = page.getByRole('dialog', { name: 'Request photo 1' }), picture = large.locator('img'); await picture.waitFor();
  assert.ok((await picture.boundingBox()).width >= 388, 'the photo fills the width of a phone'); assert.equal(await large.locator('.ring').count(), 2);
  if (process.env.SKYCAR_SHOTS) await page.screenshot({ path: `${process.env.SKYCAR_SHOTS}/large.png` });
  await large.locator('.ringed').click({ position: { x: 300, y: 60 } }); await large.getByRole('button', { name: 'Zoom out' }).waitFor();
  assert.ok((await picture.boundingBox()).width > 900); assert.ok(await large.locator('.large-photo-stage').evaluate(node => node.scrollLeft) > 300, 'it zooms in where it was tapped');
  if (process.env.SKYCAR_SHOTS) await page.screenshot({ path: `${process.env.SKYCAR_SHOTS}/zoomed.png` });
  await large.getByRole('button', { name: 'Close' }).click(); await large.waitFor({ state: 'detached' });
  // When the page checks the sign-in again, an open photo goes too, so nothing invisible blocks the page.
  await page.getByRole('button', { name: 'Open request photo 2 large' }).click(); await page.getByRole('dialog').waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.getByRole('dialog').waitFor({ state: 'detached' });

  checks = [];
  await page.reload();
  await page.getByRole('heading', { name: 'Customer’s photos of the damage' }).waitFor();
  assert.equal(await page.locator('.ringed').count(), 0); assert.equal(await page.getByText('AI ringed').count(), 0);
  // A photo lost on a weak signal comes back with one tap.
  lost = true; await page.reload(); const again = page.getByRole('button', { name: 'Try this photo again' }); await again.nth(1).waitFor();
  lost = false; await again.first().click(); await page.getByRole('button', { name: 'Open request photo 1 large' }).waitFor(); assert.equal(await again.count(), 1);
  assert.deepEqual(errors, []);
  console.log('PASS: technicians see each ring on the right photo and in the right place, and nothing extra when there are none');
} finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
