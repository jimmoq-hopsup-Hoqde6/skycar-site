// Before and after photos (D-019): a must for repairs, also on a return visit, and optional for cleaning. Mocked API.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3307', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3307'], { stdio: 'ignore' }); let browser;
try {
  let ready = false; for (let i = 0; i < 150; i++) { try { if ((await fetch(origin)).ok) { ready = true; break; } } catch { /* starting */ } await new Promise(r => setTimeout(r, 100)); } assert.ok(ready);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.SKYCAR_SHOTS ? 2 : 1 };
  const tech = await browser.newPage(phone), customer = await browser.newPage(phone), errors = [];
  for (const page of [tech, customer]) { page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); }
  const shot = async (page, name) => { if (process.env.SKYCAR_SHOTS) await page.screenshot({ path: `${process.env.SKYCAR_SHOTS}/${name}.png` }); };

  const at = hours => new Date(Date.now() + hours * 3600000).toISOString(), created = at(-200);
  let service = 'repair', state = 'completed', jobStarts = at(-1), visitStarts = at(24), fixed = false, loseUpload = true, trip = null;
  const photos = { before: null, after: null }, uploads = [], commands = [];
  const visits = () => photos.before || photos.after ? [{ round: 1, before: photos.before ? 1 : 0, after: photos.after ? 1 : 0 }] : [];
  const mine = { 'X-Skycar-Account': account }, theirs = { 'X-Skycar-Account': `guest:${id}` };
  const job = () => ({ id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service, description: service === 'repair' ? 'Scratch on the left door' : 'Full clean inside and out', postcode: '5000', state, access: 'selected', created_at: created, appointment: { starts_at: jobStarts, ends_at: at(4) }, contact: ['scheduled', 'in_progress', 'completed'].includes(state) ? { name: 'Private Owner', phone: '0400000000', address: '1 Test Street' } : null, photos: [1, 2] });
  const jobPhotos = () => service === 'repair' ? [1] : [];
  let picture;
  const image = (route, body, headers) => route.fulfill(body ? { body, contentType: 'image/jpeg', headers } : { status: 404, json: { error: { message: 'Photo unavailable', retryable: false } } });
  await tech.route(/\/api\/v1\/technician\/jobs\/.*$/, async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const fix = path.match(/fix-photos\/(before|after)(\/1\/1)?$/);
    if (path.endsWith('/trip')) {
      if (request.method() === 'POST') trip = { status: 'arrived', set_off_at: at(0), expected_at: null, arrived_at: at(0) };
      return route.fulfill({ headers: mine, json: { data: request.method() === 'POST' ? { status: 'arrived' } : { state, trip, paid: true, other: null } } });
    }
    if (request.method() === 'GET') {
      if (fix) return image(route, photos[fix[1]], mine);
      if (/-?photos\/[12]$/.test(path)) return image(route, picture, mine);
      if (/\/problem$/.test(path)) return route.fulfill({ headers: mine, json: { data: { confirmed_before: false, visits: visits(), ...(fixed ? { open: null, last: { outcome: 'fixed', note: 'Repainted the edge of the door.' } }
        : { open: { round: 1, status: 'booked', details: 'The paint edge on the door is still rough.', starts_at: visitStarts, ends_at: new Date(Date.parse(visitStarts) + 7200000).toISOString() }, last: null }) } } });
      if (/extra-work$/.test(path)) return route.fulfill({ headers: mine, json: { data: { enabled: false, items: [] } } });
      if (!path.endsWith(id)) return route.fulfill({ status: 404, json: { error: { message: 'Unavailable', retryable: false } } });
      return route.fulfill({ headers: mine, json: { data: { profile: { expert_id: account, business_name: 'Synthetic Expert', description: 'Synthetic specialist.', services: ['repair', 'cleaning'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' }, job: job(), own_quotes: [], arrival_photos: ['in_progress', 'completed'].includes(state) ? jobPhotos() : [], completion_photos: state === 'completed' ? jobPhotos() : [], customer_answer: null } } });
    }
    if (fix) {
      assert.equal(request.headers()['x-skycar-account'], account);
      const form = await new Response(request.postDataBuffer(), { headers: { 'Content-Type': request.headers()['content-type'] } }).formData(); assert.deepEqual([...form.keys()], ['photos']);
      const bytes = Buffer.from(await form.get('photos').arrayBuffer()); uploads.push([fix[1], bytes.toString('base64')]);
      if (loseUpload) { loseUpload = false; return route.abort('failed'); }
      photos[fix[1]] = bytes; return route.fulfill({ status: 201, headers: mine, json: { data: { stored: 1 } } });
    }
    const body = request.postDataJSON(); commands.push(body);
    if (body.action === 'finish_fix') { assert.ok(photos.before && photos.after); fixed = true; return route.fulfill({ headers: mine, json: { data: { status: 'closed' } } }); }
    state = body.action === 'start' ? 'in_progress' : 'completed';
    return route.fulfill({ headers: mine, json: { data: { id, action: body.action, state, quote_id: null, replayed: false } } });
  });
  await customer.route(/\/api\/v1\/care\/journey\/.*$/, async route => {
    const path = new URL(route.request().url()).pathname, fix = path.match(/fix-photos\/(before|after)\/1\/1$/);
    if (fix) return image(route, photos[fix[1]], theirs);
    if (/photos\/1$/.test(path)) return image(route, picture, theirs);
    if (/\/problem$/.test(path)) return route.fulfill({ headers: theirs, json: { data: { open: null, last: { outcome: 'fixed', note: 'Repainted the edge of the door.' }, confirmed_before: false, visits: visits() } } });
    if (/extra-work$/.test(path)) return route.fulfill({ headers: theirs, json: { data: { enabled: false, items: [] } } });
    if (!path.endsWith(id)) return route.fulfill({ status: 404, json: { error: { message: 'Unavailable', retryable: false } } });
    return route.fulfill({ headers: theirs, json: { data: { id, kind: 'guest', state, revision: 1, request: { vehicle: 'Toyota Corolla 2020', service, description: job().description, created_at: created }, details: { name: 'Private Owner', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' },
      quotes: [{ id: quoteId, expert_name: 'Synthetic Expert', expert_description: 'Synthetic specialist.', scope_summary: 'The agreed work', total_price_cents: 49500, currency: 'AUD', status: 'selected', expires_at: at(-2), starts_at: at(-1), ends_at: at(2) }], selected_quote_id: quoteId, appointment: { starts_at: at(-1), ends_at: at(2) },
      events: service === 'repair' ? [{ id: 1, type: 'completion_issue_reported', occurred_at: at(-30) }] : [], photos: [], arrival_photos: jobPhotos(), completion_photos: state === 'completed' ? jobPhotos() : [], ...(visits().length && service === 'repair' ? { fix_visits: visits() } : {}), completion_review: { state: state === 'completed' ? 'awaiting_review' : null } } } });
  });

  // A booked repair: the photos are for the arrival, and open with the technician's tap, however early they are (D-057).
  state = 'scheduled'; jobStarts = at(2); await tech.goto(`${origin}/technician/jobs/${id}`);
  await tech.getByText('When you arrive, take photos of what you’ll work on, before you start work. They open here when you tap', { exact: false }).waitFor();
  assert.equal(await tech.getByLabel('Add before photos').count(), 0); await tech.getByRole('heading', { name: 'Before photos' }).evaluate(element => element.scrollIntoView({ block: 'center' })); await shot(tech, 'arrival');
  await tech.getByRole('button', { name: 'I’m already here' }).click(); await tech.getByText(/^When you arrive, take one to three photos of what you’ll work on/).waitFor();
  assert.equal(await tech.getByLabel('Add before photos').count(), 1); assert.equal(await tech.locator('main').getByText(/hour before/i).count(), 0);
  state = 'completed'; jobStarts = at(-1); trip = null;

  // A return visit for a repair. Nothing can be added until an hour before it.
  await tech.goto(`${origin}/technician/jobs/${id}`);
  const draw = clean => tech.evaluate(clean => { const c = document.createElement('canvas'); c.width = 800; c.height = 600; const x = c.getContext('2d'), paint = x.createLinearGradient(0, 0, 0, 600); paint.addColorStop(0, '#c9ccd0'); paint.addColorStop(0.5, '#8d9298'); paint.addColorStop(1, '#5d6268'); x.fillStyle = paint; x.fillRect(0, 0, 800, 600); x.fillStyle = '#2b2e32'; x.fillRect(560, 210, 150, 34); if (!clean) { x.strokeStyle = '#f4f4f4'; x.lineWidth = 7; x.beginPath(); x.moveTo(140, 400); x.bezierCurveTo(260, 340, 340, 410, 480, 330); x.stroke(); } return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }, clean).then(data => Buffer.from(data, 'base64'));
  const scratched = await draw(false), clean = await draw(true); picture = scratched;
  // The customer's photos of the damage are there at every stage, apart from the technician's own.
  for (const stage of ['booking_requested', 'scheduled', 'in_progress', 'completed', 'cancellation_requested']) {
    state = stage; jobStarts = at(-1); await tech.reload();
    const theirs = tech.locator('#customer-photos'); await theirs.getByRole('heading', { name: 'Customer’s photos of the damage' }).waitFor();
    await tech.waitForFunction(() => [...document.querySelectorAll('#customer-photos img')].filter(image => image.naturalWidth > 0).length === 2);
    assert.ok((await theirs.getByRole('img', { name: 'Request photo 1' }).boundingBox()).width > 140, `large enough to see: ${stage}`);
    if (stage === 'scheduled' || stage === 'in_progress') {
      await tech.getByRole('heading', { name: stage === 'scheduled' ? 'Your before photos' : 'Your after photos' }).waitFor();
      await shot(tech, `damage-${stage}`);
      await tech.getByRole('link', { name: 'See the customer’s photos' }).first().click();
      await tech.waitForFunction(() => Math.abs(document.querySelector('#customer-photos').getBoundingClientRect().top) < 60);
      await shot(tech, `damage-${stage}-jump`);
    }
  }
  state = 'completed'; jobStarts = at(-1); await tech.reload();
  const problem = tech.getByRole('region', { name: 'Reported problem' }), finish = problem.getByRole('button', { name: 'The fix is finished' });
  await problem.getByText('When you arrive, take photos of what you’ll fix, before you touch anything. Take photos of the finished fix too. You’ll add them here on the day.').waitFor();
  assert.equal(await problem.getByLabel('Add before photos').count() + await finish.count(), 0);

  // On the day: before photos, then after photos, then the fix can be finished. A lost upload keeps the chosen photo.
  visitStarts = at(-0.5); await tech.reload();
  await problem.getByText('Save your before and after photos first.').waitFor(); assert.equal(await finish.isDisabled(), true);
  assert.equal(await problem.getByLabel('Add completion photos').count(), 0, 'before photos come first');
  await problem.getByLabel('Add before photos').setInputFiles({ name: 'before.jpg', mimeType: 'image/jpeg', buffer: scratched });
  const save = problem.getByRole('button', { name: 'Save before photos' }); await problem.getByText('✓ Added').waitFor();
  await problem.scrollIntoViewIfNeeded(); await shot(tech, 'visit-before');
  await save.click(); await problem.getByRole('alert').waitFor(); await tech.evaluate(() => window.dispatchEvent(new Event('focus'))); await problem.getByText('✓ Added').waitFor();
  await save.click(); await problem.getByRole('img', { name: 'Before photo 1 of the return visit' }).waitFor();
  assert.deepEqual(uploads.map(([set]) => set), ['before', 'before']); assert.equal(uploads[0][1], uploads[1][1]); assert.equal(await finish.isDisabled(), true);
  await problem.getByLabel('Add completion photos').setInputFiles({ name: 'after.jpg', mimeType: 'image/jpeg', buffer: clean }); await problem.getByText('✓ Added').waitFor();
  await problem.getByRole('button', { name: 'Save after photos' }).click(); await problem.getByRole('img', { name: 'After photo 1 of the return visit' }).waitFor();
  for (const width of [320, 390]) { await tech.setViewportSize({ width, height: 844 }); assert.equal(await tech.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); }
  await problem.getByLabel('What you did (the customer sees this)').fill('Repainted the edge of the door.'); await problem.getByRole('heading', { name: 'Before, return visit' }).scrollIntoViewIfNeeded(); await shot(tech, 'visit-after');
  await finish.click(); await problem.getByRole('heading', { name: 'The fix is finished' }).waitFor(); await problem.getByRole('img', { name: 'After photo 1 of the return visit' }).waitFor();

  // The customer sees them next to the first visit's photos before signing off.
  await customer.goto(`${origin}/care/journey/${id}`); await customer.getByRole('heading', { name: 'Before and after photos' }).waitFor();
  await customer.waitForFunction(() => [...document.querySelectorAll('img[alt$="of the return visit"]')].filter(image => image.naturalWidth > 0).length === 2);
  assert.equal(await customer.getByRole('heading', { name: 'After', exact: true }).count(), 1);
  await customer.getByRole('heading', { name: 'Before and after photos' }).evaluate(element => element.scrollIntoView()); await shot(customer, 'customer-visit');

  // Cleaning: nothing is asked for, but a chosen photo is never left behind by accident.
  service = 'cleaning'; state = 'scheduled'; photos.before = photos.after = null; await tech.reload();
  await tech.getByRole('heading', { name: 'Before photos (optional)' }).waitFor();
  await tech.getByRole('button', { name: 'I’m already here' }).click(); await tech.getByText('Optional · 0/3').waitFor();
  const start = tech.getByRole('button', { name: 'Start work', exact: true }); assert.equal(await start.isEnabled(), true); await tech.getByText('Optional · 0/3').waitFor();
  await tech.getByRole('heading', { name: 'Before photos (optional)' }).evaluate(element => element.scrollIntoView()); await shot(tech, 'cleaning-before');
  await tech.getByLabel('Add before photos').setInputFiles({ name: 'seat.jpg', mimeType: 'image/jpeg', buffer: clean }); await tech.getByText('Save or remove the photos you chose first.').waitFor(); assert.equal(await start.isDisabled(), true);
  await tech.getByRole('button', { name: 'Remove photo 1' }).click();
  await tech.getByLabel('I’m here and ready to start.').check(); await start.click(); await tech.getByRole('heading', { name: 'After photos (optional)' }).waitFor();
  await customer.reload(); await customer.getByText('Work has started. This page tells you when it’s finished.').waitFor();
  await tech.getByLabel('I’ve finished the work.').check(); await tech.getByRole('button', { name: 'Complete work', exact: true }).click();
  await tech.getByText('Work completion is recorded. The customer can sign off the work now.').waitFor(); assert.equal(await tech.getByRole('heading', { name: /After photos/ }).count(), 0);
  await customer.reload(); await customer.getByText('Check the work, then sign it off.').waitFor(); assert.equal(await customer.locator('main').getByText(/photos are below|after photos/i).count(), 0);
  assert.deepEqual(commands.map(command => command.action), ['finish_fix', 'start', 'complete']); assert.deepEqual(errors, []);
  console.log('PASS: return visit for a repair needs before and after photos (lost upload, order, customer view); cleaning starts and finishes without them (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
