// A technician's whole job on a phone, one step at a time, on a slow connection (D-060). One mocked job; real rules run in PostgreSQL.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3241', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', extraId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3241'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(origin)).ok) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.route('https://www.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Maps</h1>' }));
  const tech = await context.newPage(), errors = []; tech.setDefaultTimeout(15000); tech.on('pageerror', error => errors.push(error.message));
  await mkdir('.garage-qa', { recursive: true });
  const shot = name => tech.screenshot({ path: `.garage-qa/steps-${name}.png` });
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString();

  let state = 'scheduled', trip = null, before = [], after = [], starts = at(-0.05), slow = 0, enabled = true, items = [], access = 'selected', failList = false, service = 'repair';
  const sent = [], created = at(-48), estimate = { status: 'estimated', source: 'service', low_cents: 52300, high_cents: 61400, lines: [{ panel: 'right-rear-door', label: 'Right rear door', low_cents: 52300, high_cents: 61400, note: null }] };
  const mark = { kind: 'scratch', size: '5_to_15cm', paint: 'surface_only', place: 'flat', sure: true, ring: { cx: 0.5, cy: 0.5, rx: 0.22, ry: 0.08 }, similar: { jobs: 4, low_cents: 50000, high_cents: 65000 } };
  const draw = (width, height, colour) => tech.evaluate(([width, height, colour]) => { const c = document.createElement('canvas'); c.width = width; c.height = height; const x = c.getContext('2d'), paint = x.createLinearGradient(0, 0, 0, height); paint.addColorStop(0, '#c9ccd0'); paint.addColorStop(1, colour); x.fillStyle = paint; x.fillRect(0, 0, width, height); x.strokeStyle = '#f4f4f4'; x.lineWidth = 6; x.beginPath(); x.moveTo(width * .32, height * .52); x.lineTo(width * .68, height * .47); x.stroke(); return c.toDataURL('image/jpeg', .9).split(',')[1]; }, [width, height, colour]).then(text => Buffer.from(text, 'base64'));
  const upright = await draw(600, 1000, '#5d6268'), mine = await draw(800, 600, '#3a3f45');
  const detail = () => ({ profile: { expert_id: account, business_name: 'Synthetic Expert', description: 'Synthetic specialist.', services: ['repair', 'cleaning'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' },
    job: { id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service, description: 'Damage: Scratch on the right rear door. AI estimate $662.50–777, all fees and GST included. Please call first.', postcode: '5000', state, access, created_at: created, appointment: access === 'selected' && state !== 'booking_requested' ? { starts_at: starts, ends_at: at(3) } : null, contact: access === 'selected' && ['scheduled', 'in_progress', 'completed'].includes(state) ? { name: 'Sam Example', phone: '0400000000', address: '1 Test Street', suburb: 'Norwood', postcode: '5067' } : null, photos: [1, 2] },
    photo_groups: [{ panel: 'right-rear-door', views: ['wide', 'close'] }], photo_checks: [{ slot: 1, label: 'Right rear door', marks: [mark] }], estimate,
    own_quotes: [{ id: quoteId, scope_summary: 'Repair and repaint the right rear door', technician_price_cents: 65000, total_price_cents: 82225, currency: 'AUD', status: access === 'selected' ? 'selected' : 'issued', expires_at: at(100), starts_at: null, ends_at: null }],
    arrival_photos: before, completion_photos: after, ...(access === 'selected' ? { cancel_together: { possible: ['scheduled', 'in_progress'].includes(state), offer: null } } : {}) });
  await tech.route(/\/api\/v1\/technician\//, async route => {
    const request = route.request(), path = new URL(request.url()).pathname, headers = { 'X-Skycar-Account': account }, post = request.method() === 'POST';
    const answer = data => route.fulfill({ headers, json: { data } });
    if (slow) await new Promise(resolve => setTimeout(resolve, slow));
    if (path.endsWith('/trip')) {
      if (!post) return answer({ state, trip, paid: true, other: null });
      const { action } = request.postDataJSON(); sent.push(action);
      trip = { set_off_at: at(0), arrived_at: null, expected_at: null, ...trip, status: { set_off: 'driving', arrive: 'arrived', pause: 'paused', resume: 'driving' }[action], ...(action === 'arrive' ? { arrived_at: at(0) } : {}) };
      return answer({ status: trip.status });
    }
    if (path.endsWith('/extra-work')) {
      if (post) { const body = request.postDataJSON(); sent.push(`extra:${body.action}`); items = [{ id: extraId, description: body.description, technician_price_cents: body.price_cents, total_price_cents: 30000, status: 'sent', payment_status: 'none', payout_status: 'none', created_at: at(0), paid_at: null }]; items[0].id = body.id; }
      return answer({ enabled, items });
    }
    if (post && /-photos$/.test(path)) { sent.push(path.split('/').at(-1)); if (path.includes('arrival')) before = [1]; else after = [1]; return route.fulfill({ status: 201, headers, json: { data: { stored: 1 } } }); }
    if (post) { const { action } = request.postDataJSON(); sent.push(action); state = action === 'start' ? 'in_progress' : 'completed'; return answer({ id, action, state, quote_id: null, replayed: false }); }
    if (/photos\/\d$/.test(path)) return route.fulfill({ headers, contentType: 'image/jpeg', body: path.includes('/photos/') ? upright : mine });
    if (path.endsWith(id)) return failList ? route.abort('failed') : answer(detail());
    return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test', retryable: false } } });
  });
  const card = tech.getByRole('region', { name: 'Your next step' }), now = card.locator('li[aria-current=step]');
  const loaded = () => tech.waitForFunction(() => [...document.querySelectorAll('#customer-photos img')].filter(image => image.naturalWidth).length === 2);
  const settle = () => tech.waitForTimeout(slow * 2 + 300);
  const top = () => card.evaluate(node => node.getBoundingClientRect().top);

  // While pricing, the AI's prices are there. Once booked, the technician's own pay is the only amount.
  access = 'invited'; state = 'quotes_ready'; starts = at(-0.05);
  await tech.goto(`${origin}/technician/jobs/${id}`); await tech.getByText('More about this job').click(); await tech.getByText('$523.00 to $614.00').first().waitFor().catch(async error => { console.log(await tech.locator('main').innerText()); throw error; });
  access = 'selected';
  for (state of ['booking_requested', 'scheduled', 'in_progress', 'completed', 'cancellation_requested']) {
    await tech.reload(); await tech.getByRole('heading', { name: 'Your payment' }).waitFor(); await loaded();
    const text = await tech.locator('main').innerText(), amounts = new Set(text.match(/\$[\d,.]*\d/g));
    assert.deepEqual([...amounts], ['$650.00'], `only the technician's pay: ${state}`);
    assert.match(text, /Scratch on the right rear door\. Please call first\./); assert.doesNotMatch(text, /Valid until|Customer total|similar past repairs|estimate/i, state);
  }

  // The rings sit on the picture, also when it is upright.
  state = 'scheduled'; await tech.reload(); await loaded();
  const [ring, picture] = await tech.locator('#customer-photos .ringed').first().evaluate(box => [box.querySelector('svg'), box.querySelector('img')].map(node => { const r = node.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }));
  ring.forEach((value, index) => assert.ok(Math.abs(value - picture[index]) < 1.5, `rings cover the picture exactly: ${ring} / ${picture}`));
  assert.ok(Math.abs(picture[2] / picture[3] - 0.6) < 0.02, 'no bars beside the picture');
  await tech.locator('#customer-photos').evaluate(node => node.scrollIntoView()); await shot('rings'); await tech.evaluate(() => scrollTo(0, 0));

  // From here on, a slow connection: every answer takes 1.2 seconds.
  slow = 1200;
  await now.getByText('Drive').waitFor(); await shot('1-drive');
  assert.ok((await card.getByRole('link', { name: 'I’m on my way' }).boundingBox()).y < 844, 'the first step is on the first screen');
  const popup = context.waitForEvent('page'); await card.getByRole('link', { name: 'I’m on my way' }).click(); await (await popup).close();
  await now.getByText('Arrive').waitFor(); await shot('2-arrive');
  await card.getByRole('button', { name: 'I’ve arrived' }).and(tech.locator(':enabled')).click();
  await card.getByRole('heading', { name: 'Your before photos' }).waitFor(); await settle(); await shot('3-before');

  /** Chooses and saves a photo somewhere down the page. The page must neither jump nor go blank. */
  async function photo(label, save, next, saved) {
    assert.equal(await card.getByRole('button', { name: save }).count(), 0, 'no greyed-out button'); await card.getByText(/^No (before|after) photo saved yet\./).waitFor();
    assert.equal(await card.getByRole('button', { name: /Repair completed|Yes, start work/ }).count(), 0);
    await card.getByLabel(label).setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: mine });
    const button = card.getByRole('button', { name: save }); await button.and(tech.locator(':enabled')).waitFor();
    // The phone's photo picker makes the browser check the page again when it closes.
    await button.evaluate(node => node.scrollIntoView({ block: 'center' }));
    const start = await tech.evaluate(() => scrollY); assert.ok(start > 0, 'scrolled down');
    await tech.evaluate(() => window.dispatchEvent(new Event('focus'))); await tech.waitForTimeout(100);
    assert.equal(await tech.evaluate(() => scrollY), start, 'checking the sign-in keeps the place'); assert.equal(await tech.getByText('Sam Example').isVisible(), false, 'and hides what is private');
    await button.and(tech.locator(':enabled')).waitFor(); await button.waitFor(); assert.equal(await tech.evaluate(() => scrollY), start);
    await tech.evaluate(() => { window.blank = 0; window.watch = setInterval(() => { if (document.querySelector('.technician-private').inert) window.blank++; }, 20); });
    await button.click(); await card.getByRole('heading', { name: next }).waitFor(); await card.getByText(saved).waitFor(); await card.getByRole('img', { name: /^(Before|Completion) photo 1$/ }).waitFor();
    assert.ok(await top() >= -1 && await top() < 422, `the next step is in view (${await top()})`);
    const y = await tech.evaluate(() => scrollY); await settle();
    assert.equal(await tech.evaluate(() => scrollY), y, 'the fresh copy arrives without moving the page');
    assert.equal(await tech.evaluate(() => { clearInterval(window.watch); return window.blank; }), 0, 'the page stays on screen');
  }
  await photo('Add before photos', 'Save before photos', 'Does the price match the repair?', '1 before photo saved'); await shot('4-price');
  const start = card.getByRole('button', { name: 'Yes, start work' });
  assert.match(await card.innerText(), /\$650\.00 before GST[\s\S]*Repair and repaint the right rear door/);
  // It doesn't match: the price stays, and additional work is offered right there.
  assert.equal(await card.getByRole('button', { name: 'Additional work' }).count(), 0);
  await card.getByRole('button', { name: 'No, it doesn’t match' }).click(); await card.getByRole('button', { name: 'Additional work' }).waitFor(); await shot('4-no-match');
  await card.getByRole('button', { name: 'Additional work' }).click();
  await card.getByRole('textbox').first().fill('The guard is scratched too'); await card.getByRole('textbox').nth(1).fill('200');
  await card.locator('form button[type=submit]').click(); await card.getByText('Waiting for the customer. Don’t start this work yet.').waitFor(); await settle(); await shot('4-additional');
  await start.click(); await card.getByRole('heading', { name: 'Your after photos' }).waitFor(); await settle(); await shot('5-after');
  await photo('Add completion photos', 'Save after photos', 'Is the repair completed?', '1 after photo saved'); await shot('6-done');
  // The signal drops straight after the last tap: it is recorded, and nothing private disappears.
  failList = true;
  await card.getByLabel('I’ve finished the work.').check(); await card.getByRole('button', { name: 'Repair completed' }).click();
  await tech.getByRole('heading', { name: 'Work completed' }).waitFor(); assert.equal(await card.count(), 0); await tech.getByText('Sam Example').waitFor();
  failList = false; await settle(); await shot('7-finished');
  assert.deepEqual(sent, ['set_off', 'arrive', 'arrival-photos', 'extra:send', 'start', 'completion-photos', 'complete']);

  // Before the booked time the start waits, and opens by itself. Without additional work, the way on is the messages.
  slow = 0; state = 'scheduled'; after = []; items = []; enabled = false; starts = new Date(Date.now() + 6000).toISOString(); await tech.reload();
  await card.getByText('You can start at the booked time', { exact: false }).waitFor(); assert.equal(await start.isDisabled(), true);
  await card.getByRole('button', { name: 'No, it doesn’t match' }).click(); await card.getByRole('link', { name: 'talk to the customer' }).waitFor(); await card.getByRole('link', { name: 'cancel together' }).waitFor();
  await start.and(tech.locator(':enabled')).waitFor();
  // Cleaning: photos are optional, one tap passes them over.
  service = 'cleaning'; before = []; await tech.reload(); await card.getByRole('button', { name: 'Continue without photos' }).click(); await start.click();
  await card.getByRole('button', { name: 'Continue without photos' }).click(); await card.getByRole('heading', { name: 'Is the job completed?' }).waitFor();

  for (const width of [320, 390, 1440]) { await tech.setViewportSize({ width, height: 900 }); assert.equal(await tech.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no sideways scrolling at ${width}`); if (width !== 390) await shot(`width-${width}`); }
  assert.deepEqual(errors, []);
  console.log('PASS: booked job shows only the pay → rings on upright photos → drive, arrive, before, price, additional work, after, completed on a slow connection without jumping or going blank → waits for the booked time → cleaning without photos (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
