// Past repairs on profiles (D-049): the built app against a synthetic local Supabase. The pictures are drawn, not real cars.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { drawRepair } from './support/repair.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3261, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const customer = '11111111-1111-4111-8111-111111111111', staff = '77777777-7777-4777-8777-777777777777', id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', car = '22222222-2222-4222-8222-222222222222';
const expert = '9f3a21c7-3333-4333-8333-333333333333', quoteId = '55555555-5555-4555-8555-555555555555', oldPicture = '66666666-6666-4666-8666-666666666666';
const day = n => new Date(Date.now() + n * 86400000).toISOString();
let pictures, state = 'completed', status = 'private', shown = [{ picture: oldPicture, part: 'Door' }], refuse = false;
const files = new Map(), removed = [], calls = [];
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url'), seconds = Math.floor(Date.now() / 1000);
const sessionFor = sub => { const user = { id: sub, aud: 'authenticated', email: 'someone@example.test', created_at: day(-9) };
  return { access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub, aud: 'authenticated', role: 'authenticated', exp: seconds + 3600 })}.c3ludGhldGlj`, refresh_token: 'x', expires_in: 3600, expires_at: seconds + 3600, token_type: 'bearer', user }; };
const evidence = side => [{ slot: 1, mime_type: 'image/jpeg', size_bytes: pictures[side].length, sha256: createHash('sha256').update(pictures[side]).digest('hex') }];
const stub = createServer(async (req, res) => {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks), path = new URL(req.url, 'http://stub').pathname, one = req.headers.accept?.includes('pgrst.object');
  const reply = (value, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const who = (() => { try { return JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')).sub; } catch { return null; } })();
  if (path === '/auth/v1/user') return who ? reply(sessionFor(who).user) : reply({ message: 'no session' }, 401);
  if (path.startsWith('/storage/')) {
    if (req.method === 'DELETE') { removed.push(...JSON.parse(body).prefixes); for (const name of JSON.parse(body).prefixes) files.delete(name); return reply([]); }
    // Only photos that arrived completely count (D-019).
    if (path.endsWith('/object/list/private-media')) return reply(/^care-(arrival|completion)\//.test(JSON.parse(body).prefix) ? [{ name: 'manifest.json' }, { name: 'photo-1' }] : []);
    const name = path.split('/private-media/')[1];
    if (req.method === 'POST') { files.set(name, body); return reply({ Key: name, Id: name }); }
    const side = name?.startsWith(`care-arrival/${id}`) ? 'before' : name?.startsWith(`care-completion/${id}`) ? 'after' : null;
    const file = side ? (name.endsWith('manifest.json') ? Buffer.from(JSON.stringify(evidence(side))) : pictures[side]) : name === `repair-photos/${oldPicture}/before.jpg` ? pictures.oldBefore : name === `repair-photos/${oldPicture}/after.jpg` ? pictures.oldAfter : files.get(name);
    if (!file) return reply({ statusCode: '404', error: 'not_found', message: 'Object not found' }, 404);
    res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(file);
  }
  const table = path.replace('/rest/v1/', ''), input = body.length && table.startsWith('rpc/') ? JSON.parse(body) : {};
  const comparing = state === 'quotes_ready';
  if (table.startsWith('rpc/care_repair_')) calls.push([table, input]);
  if (table === 'rpc/care_repair_share_state') return reply({ expert: 'Example Mobile Repairs', possible: true, status });
  if (table === 'rpc/care_repair_share_set') { status = input.p_allow ? 'waiting' : 'private'; const old = shown.find(item => item.mine)?.picture ?? null; if (!input.p_allow) shown = shown.filter(item => !item.mine); return reply({ remove: old }); }
  if (table === 'rpc/care_repair_share_queue') return reply({ waiting: status === 'waiting' ? [{ id, business_name: 'Example Mobile Repairs', allowed_at: day(0), before: 1, after: 1 }] : [], shown: shown.filter(item => item.mine).map(item => ({ ...item, id, business_name: 'Example Mobile Repairs' })) });
  if (table === 'rpc/care_repair_share_decide') {
    if (refuse) return reply({ code: 'P0001', message: 'REPAIR_PHOTOS_CHANGED' }, 400);
    const old = shown.find(item => item.mine)?.picture ?? null; shown = shown.filter(item => !item.mine);
    status = input.p_picture ? 'shown' : 'declined'; if (input.p_picture) shown.unshift({ picture: input.p_picture, part: input.p_part, mine: true });
    return reply({ remove: old });
  }
  if (table === 'rpc/care_repair_gallery') return reply(shown.length ? { [expert]: { total: shown.length, repairs: shown.slice(0, input.p_limit).map(({ picture, part }) => ({ picture, part })) } } : {});
  if (table === 'rpc/care_repair_picture_is_public') return reply(shown.some(item => item.picture === input.p_picture));
  if (table === 'rpc/care_review_profile') return reply({ name: 'Example Mobile Repairs', count: 1, average: 5, reviews: [{ stars: 5, comment: 'Careful paint match.', date: '2026-12-20' }] });
  if (table === 'rpc/care_technician_profiles') return reply({ [expert]: { rating_average: 5, rating_count: 1, jobs_completed: 4, next_available: null } });
  if (table === 'rpc/care_rating_state') return reply({ expert: 'Example Mobile Repairs', expert_id: expert, eligible: true, submitted: true });
  if (table === 'rpc/care_payment_summary') return reply(comparing ? [] : [{ status: 'held', amount_cents: 48000, held_at: day(-1), partial_refunded_cents: null }]);
  if (table.startsWith('rpc/')) return reply(null);
  const rows = {
    user_roles: [{ user_id: who, role: who === staff ? 'admin' : 'customer' }],
    care_requests: [{ id, customer_id: customer, vehicle_id: car, service: 'repair', description: 'Scratch on the rear bumper', preferred_window: 'flexible', created_at: day(-3) }],
    vehicles: [{ make: 'Mazda', model: '3', year: 2020, owner_id: customer }],
    care_journeys: [{ state, customer_details: { name: 'Test Customer', phone: '0400 000 000', suburb: 'Adelaide', postcode: '5000' }, selected_quote_id: comparing ? null : quoteId, starts_at: comparing ? null : day(-1), ends_at: comparing ? null : day(-.9), completion_review_state: comparing ? null : 'confirmed', completion_issue_details: null, revision: 1, updated_at: day(0) }],
    care_reviewed_quotes: [{ id: quoteId, expert_id: expert, expert_name: 'Example Mobile Repairs', expert_description: 'Synthetic', scope_summary: 'Sand, fill and repaint the bumper scratch.', total_price_cents: 48000, currency: 'AUD', status: comparing ? 'issued' : 'selected', expires_at: day(1), starts_at: day(2), ends_at: day(2.1), created_at: day(-1) }],
  };
  const found = rows[table] ?? [];
  return one ? (found.length ? reply(found[0]) : reply({ code: 'PGRST116', message: '0 rows', details: 'The result contains 0 rows' }, 406)) : reply(found);
});
stub.listen(0, '127.0.0.1'); await once(stub, 'listening');
const start = (port, on) => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore',
  env: { ...process.env, SKYCAR_ENV: 'demo', FEATURE_CARE: 'true', FEATURE_REPAIR_PHOTOS: String(on), NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${stub.address().port}`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-only', SUPABASE_SECRET_KEY: `sb_secret_${'x'.repeat(24)}` } });
const ready = async port => { for (let i = 0; i < 150; i++) { try { if ((await fetch(`http://127.0.0.1:${port}`)).ok) return; } catch { /* starting */ } await new Promise(done => setTimeout(done, 100)); } assert.fail('the app did not start'); };
const servers = [start(PORT, true), start(PORT + 1, false)];
let browser;
try {
  await Promise.all([ready(PORT), ready(PORT + 1)]);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  pictures = { before: await drawRepair(browser, true), after: await drawRepair(browser, false), oldBefore: await drawRepair(browser, true, true), oldAfter: await drawRepair(browser, false, true) };
  const errors = [];
  const signedIn = async who => { const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); if (who) for (const port of [PORT, PORT + 1]) await context.addCookies([{ name: 'sb-127-auth-token', value: `base64-${encode(sessionFor(who))}`, url: `http://127.0.0.1:${port}` }]);
    const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); return page; };
  const fits = async page => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `width ${width}`); } };
  const loaded = (page, scope) => page.waitForFunction(selector => { const images = [...document.querySelectorAll(selector)]; return images.length && images.every(image => { image.loading = 'eager'; return image.naturalWidth > 0; }); }, `${scope} img`);
  const buyer = await signedIn(customer), desk = await signedIn(staff), visitor = await signedIn(null);

  // Switched off: nobody is asked and nothing is public.
  const off = `http://127.0.0.1:${PORT + 1}`;
  await buyer.goto(`${off}/care/journey/${id}`); await buyer.getByRole('heading', { name: 'Before and after photos' }).waitFor();
  assert.equal(await buyer.locator('.share-repair').count(), 0);
  await visitor.goto(`${off}/care/technicians/${expert}/reviews`); await visitor.getByText('Careful paint match.').waitFor();
  assert.equal(await visitor.locator('.past-repairs').count(), 0);
  assert.equal((await fetch(`${off}/api/v1/care/repairs/${oldPicture}/after`)).status, 404);
  assert.deepEqual(calls, []);

  // The customer is asked once the job is finished. Nothing is sent until they say yes.
  await buyer.goto(`${origin}/care/journey/${id}`);
  const ask = buyer.locator('.share-repair');
  await ask.getByRole('heading', { name: 'Can we show this repair?' }).waitFor();
  assert.equal(calls.some(([name]) => name.endsWith('_set')), false);
  await fits(buyer); await buyer.addStyleTag({ content: '.app-dock{display:none}' }); await ask.screenshot({ path: `${shots}/repair-ask.png` });
  await ask.getByRole('button', { name: 'Yes, show my photos' }).click();
  await ask.getByText(/We’ll cover any number plate and check/).waitFor();
  assert.deepEqual(calls.find(([name]) => name.endsWith('_set'))[1], { p_journey: id, p_actor: customer, p_guest_key: null, p_allow: true });

  // Staff can't show it before looking at both photos. A box drawn on the picture is really in the copy.
  await desk.route('**/api/v1/operations/technician-applications', route => route.fulfill({ json: { data: { applications: [] } } }));
  await desk.goto(`${origin}/operations/technicians`);
  const review = desk.getByRole('article', { name: 'Repair by Example Mobile Repairs' }), show = review.getByRole('button', { name: 'Show on their profile' });
  await review.getByRole('checkbox').check(); await review.getByLabel('What was repaired?').selectOption('Bumper');
  for (const canvas of await review.locator('canvas').all()) {
    await canvas.scrollIntoViewIfNeeded();
    const area = await canvas.boundingBox(), at = (x, y) => [area.x + area.width * x, area.y + area.height * y];
    await desk.mouse.move(...at(.37, .68)); await desk.mouse.down(); await desk.mouse.move(...at(.63, .84), { steps: 3 }); await desk.mouse.up();
  }
  assert.equal(await review.getByRole('checkbox').isChecked(), false, 'a changed picture must be checked again');
  await show.click(); assert.equal(files.size, 0);
  for (const width of [320, 1440, 390]) { await desk.setViewportSize({ width, height: 844 }); assert.ok(await desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `staff ${width}`); }
  await review.getByRole('checkbox').check(); await review.screenshot({ path: `${shots}/repair-cover.png` });
  // The customer took it back while staff were covering: the copies are deleted again.
  refuse = true; await review.getByRole('checkbox').check(); await show.click(); await desk.getByText(/took back their yes/).waitFor();
  assert.equal(files.size, 0); assert.equal(removed.length, 2); refuse = false;
  await review.getByRole('checkbox').check(); await show.click(); await review.waitFor({ state: 'detached' });
  assert.equal(files.size, 2); const mine = shown[0].picture;
  assert.ok(files.has(`repair-photos/${mine}/before.jpg`));
  const pixel = await desk.evaluate(async url => { const bitmap = await createImageBitmap(await (await fetch(url)).blob()), c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d'); c.drawImage(bitmap, 0, 0); return [...c.getImageData(bitmap.width / 2, Math.round(bitmap.height * .77), 1, 1).data.slice(0, 3)]; }, `/api/v1/care/repairs/${mine}/before`);
  for (const [i, value] of [0x2b, 0x2f, 0x33].entries()) assert.ok(Math.abs(pixel[i] - value) < 8, `the plate is covered: ${pixel}`);

  // Anyone sees it on the profile, without the booking, the car or the customer.
  await visitor.goto(`${origin}/care/technicians/${expert}/reviews`);
  await visitor.getByRole('heading', { name: 'Past repairs' }).waitFor(); assert.equal(await visitor.locator('.past-repairs li').count(), 2);
  await loaded(visitor, '.past-repairs'); await fits(visitor);
  assert.doesNotMatch(await visitor.content(), new RegExp(`${id}|Mazda|Test Customer|0400 000 000`));
  await visitor.addStyleTag({ content: '.app-dock{display:none}' }); await visitor.screenshot({ path: `${shots}/repair-profile.png`, fullPage: true });
  assert.equal((await fetch(`${origin}/api/v1/care/repairs/${id}/before`)).status, 404, 'a booking id opens nothing');

  // While comparing quotes: the newest repair, with the way to the rest. Booking stays above it.
  state = 'quotes_ready'; await buyer.goto(`${origin}/care/journey/${id}`);
  const quote = buyer.getByRole('article', { name: 'Quote from Example Mobile Repairs' });
  await quote.getByText('A past repair').waitFor(); await loaded(buyer, '.past-repairs');
  assert.equal(await quote.getByRole('link', { name: 'See all 2 past repairs' }).getAttribute('href'), `/care/technicians/${expert}/reviews#past-repairs`);
  assert.ok((await quote.getByRole('button', { name: /^Book/ }).boundingBox()).y < (await quote.locator('.past-repairs').boundingBox()).y);
  await fits(buyer); await buyer.addStyleTag({ content: '.app-dock{display:none}' }); await quote.screenshot({ path: `${shots}/repair-quote.png` });

  // Taking it back: gone from the profile and the address, and the copies are deleted.
  state = 'completed'; await buyer.goto(`${origin}/care/journey/${id}`);
  await ask.getByText(/is on their profile/).waitFor(); await ask.getByRole('button', { name: 'Keep my photos private' }).click();
  await ask.getByRole('button', { name: 'Yes, show my photos' }).waitFor();
  assert.equal(files.size, 0); assert.equal((await fetch(`${origin}/api/v1/care/repairs/${mine}/before`)).status, 404);
  assert.equal((await fetch(`${origin}/api/v1/operations/repair-photos`)).status, 401);
  assert.deepEqual(errors, []);
  console.log('PASS: past repairs show only after the customer’s yes and covered copies, and go when it is taken back');
} finally { await browser?.close(); for (const server of servers) server.kill('SIGTERM'); stub.closeAllConnections(); await new Promise(resolve => stub.close(resolve)); }
