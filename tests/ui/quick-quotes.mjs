// A technician answers many requests one after another, then agrees on a day and time with the customer who chose them (D-034, mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3227', uuid = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const account = uuid('b'), expert = uuid('c'), id = uuid(1), guest = `guest:${id}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3227'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const now = Date.parse('2027-01-12T00:00:00Z'), iso = minutes => new Date(now + minutes * 60000).toISOString(); // 10:30 am in Adelaide
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Australia/Perth' });
  const tech = await context.newPage(), customer = await context.newPage(), errors = [];
  for (const page of [tech, customer]) { page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); await page.clock.install({ time: now }); }

  const line = (label, low, high) => ({ label, low_cents: low, high_cents: high, note: null });
  const estimate = (...lines) => ({ status: 'estimated', source: 'service', low_cents: lines.reduce((sum, item) => sum + item.low_cents, 0), high_cents: lines.reduce((sum, item) => sum + item.high_cents, 0), lines });
  const people = [
    [1, 'Mazda 3 2021', 'Scratch along the front bumper', estimate(line('Front bumper', 42000, 55000)), 12],
    [2, 'Toyota Corolla 2020', 'Dent in the left front guard', estimate(line('Left front guard', 60000, 70000)), 5],
    [3, 'Hyundai i30 2019', 'Deep scratch over two doors', estimate(line('Left front door', 60000, 70000), line('Left rear door', 30000, 50000)), 18],
    [4, 'Ford Ranger 2022', 'Tailgate scraped on a post', null, 25],
  ];
  let state = 'review', agreed = null, loseNext = false, listDown = false, listTries = 0, detailLost = true, timesDown = 0, held = null, events = [], paying = { status: 'not_requested' }; const quoted = {}, gone = new Set(), commands = [], times = [], stored = new Map();
  const profile = { expert_id: expert, business_name: 'Coastline Paint Repair', description: 'Mobile paint repairs.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const job = ([n, vehicle, description, , ago]) => { const chosen = n === 1 && !['review', 'quotes_ready'].includes(state);
    return { id: uuid(n), kind: 'guest', vehicle, service: 'repair', description, postcode: '5000', state: chosen ? state : quoted[n] ? 'quotes_ready' : 'review', access: chosen ? 'selected' : 'invited', created_at: iso(-60 + n), appointment: chosen ? agreed : null, contact: null, ago }; };
  const listed = () => people.filter(([n]) => !gone.has(n));
  const mine = { 'X-Skycar-Account': account }, theirs = { 'X-Skycar-Account': guest };
  const suggestions = [['2027-01-12T22:30:00Z', '2027-01-13T01:30:00Z'], ['2027-01-14T02:30:00Z', '2027-01-14T05:30:00Z'], ['2027-01-14T22:30:00Z', '2027-01-15T01:30:00Z']].map(([starts_at, ends_at]) => ({ starts_at: new Date(starts_at).toISOString(), ends_at: new Date(ends_at).toISOString() }));
  let offer = null;
  const time = (route, role, headers) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const command = request.postDataJSON(); times.push({ role, command });
      if (command.action === 'accept') { assert.notEqual(offer.by, role); assert.equal(command.id, offer.id); agreed = { starts_at: offer.starts_at, ends_at: offer.ends_at }; state = 'scheduled'; }
      else if (command.action === 'book') { assert.equal(role, 'customer'); agreed = { starts_at: command.starts_at, ends_at: command.ends_at }; state = 'scheduled'; held = iso(60); }
      else if (offer?.id !== command.id) offer = { id: command.id, by: role, starts_at: command.starts_at, ends_at: command.ends_at };
      if (loseNext) { loseNext = false; return route.abort('failed'); }
    }
    const open = state === 'booking_requested';
    return route.fulfill({ headers, json: { data: { open, offer: open ? offer : null, minutes: 180, suggestions: open ? suggestions : [] } } });
  };
  const chat = (route, headers) => route.fulfill({ headers, json: { data: { enabled: true, open: true, unread: 0, messages: state === 'review' ? [] : [{ id: 1, sender: 'customer', body: 'Hi, is the driveway at home OK?', created_at: iso(3) }] } } });
  await tech.route(/\/api\/v1\/technician\//, route => {
    const request = route.request(), path = new URL(request.url()).pathname, headers = mine;
    if (path.endsWith('/time')) return time(route, 'technician', headers);
    if (path.endsWith('/messages')) return chat(route, headers);
    if (path === '/api/v1/technician/jobs' && listDown) { listTries++; return route.abort('failed'); }
    if (path === '/api/v1/technician/jobs') return route.fulfill({ headers, json: { data: { profile, jobs: listed().map(person => { const { ago, ...rest } = job(person); void ago; return rest; }), has_more: false,
      distances: Object.fromEntries(listed().map(person => [uuid(person[0]), person[4]])),
      requests: listed().filter(person => job(person).access === 'invited').map(([n, , description, price]) => ({ id: uuid(n), estimate: price, scope: price ? `Repair: ${price.lines.map(item => item.label).join(', ')}.` : `Work as requested: ${description}`, quote: quoted[n] ? { price_cents: quoted[n], expires_at: iso(7 * 1440) } : null })) } } });
    const found = people.find(([n]) => path.endsWith(`/jobs/${uuid(n)}`));
    if (!found) return route.fulfill({ status: 404, json: { error: { message: 'Not part of this test', retryable: false } } });
    if (request.method() === 'POST') {
      const key = request.headers()['idempotency-key'], body = request.postDataJSON(), [n] = found; commands.push({ n, key, body });
      if (!stored.has(key)) { stored.set(key, body); if (body.action === 'decline') gone.add(n); else quoted[n] = body.payload.total_price_cents; }
      if (loseNext) { loseNext = false; return route.abort('failed'); }
      return route.fulfill({ headers, json: { data: { id: uuid(n), action: body.action, state: body.action === 'quote' ? 'quotes_ready' : 'review', quote_id: body.action === 'quote' ? uuid(9) : null, replayed: false } } });
    }
    // The first card's details are lost once. The third customer has two photos, and neither can be shown.
    if (found[0] === 1 && detailLost) { detailLost = false; return route.abort('failed'); }
    const { ago, ...rest } = job(found); void ago;
    return route.fulfill({ headers, json: { data: { profile, job: { ...rest, photos: found[0] === 3 ? [1, 2] : [] }, own_quotes: quoted[found[0]] ? [{ id: uuid(9), scope_summary: 'The agreed work', technician_price_cents: quoted[found[0]], total_price_cents: quoted[found[0]] * 1.25, currency: 'AUD', status: 'issued', expires_at: iso(7 * 1440), starts_at: null, ends_at: null }] : [], estimate: found[3] } } });
  });
  await customer.route(/\/api\/v1\/care\/journey\//, route => {
    const path = new URL(route.request().url()).pathname, headers = theirs;
    if (path.endsWith('/time') && timesDown) return route.fulfill({ status: timesDown, json: { error: { message: 'Not now', retryable: timesDown >= 500 } } });
    if (path.endsWith('/time')) return time(route, 'customer', headers);
    if (path.endsWith('/messages')) return chat(route, headers);
    if (!path.endsWith(id)) return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test', retryable: false } } });
    if (route.request().method() === 'POST') { const { action, payload } = route.request().postDataJSON(); assert.equal(action, 'select_quote'); assert.deepEqual(payload, { quote_id: uuid(9), address: '1 Test Street' }); state = 'booking_requested'; return route.fulfill({ headers, json: { data: { id, state, replayed: false } } }); }
    return route.fulfill({ headers, json: { data: { id, kind: 'guest', state: state === 'review' && quoted[1] ? 'quotes_ready' : state, revision: 1, request: { vehicle: 'Mazda 3 2021', service: 'repair', description: 'Scratch along the front bumper', created_at: iso(-59) },
      details: { name: 'Sam Example', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' }, quotes: [{ id: uuid(9), expert_id: expert, expert_name: 'Coastline Paint Repair', expert_description: 'Mobile paint repairs.', scope_summary: 'Repair: Front bumper.', total_price_cents: 61400, currency: 'AUD', status: ['review'].includes(state) ? 'issued' : 'selected', expires_at: iso(7 * 1440), starts_at: null, ends_at: null }],
      selected_quote_id: state === 'review' ? null : uuid(9), appointment: agreed, held_until: held, wait: state === 'booking_requested' ? { kind: 'booking', asked: 1, asked_first: false, due_at: iso(60), chased: false, emails: true } : null, events, photos: [], completion_photos: [], completion_review: { state: null }, payment: paying } } });
  });
  await mkdir('.garage-qa', { recursive: true });
  const fits = async page => { for (const width of [320, 390, 1280]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no sideways scrolling at ${width}`); } await page.setViewportSize({ width: 390, height: 844 }); };

  // Four customers are waiting. The one who has waited longest comes first, each with the price Skycar suggests.
  await tech.goto(`${origin}/technician/jobs`);
  const answers = tech.getByRole('region', { name: /^Needs your answer/ }), bar = tech.locator('.request-bar');
  await tech.getByRole('heading', { name: 'Needs your answer 4' }).waitFor();
  assert.deepEqual(await answers.locator('.home-what > strong').allInnerTexts(), people.map(person => person[1]));
  assert.deepEqual(await answers.locator('.home-amount').allInnerTexts(), ['$485', '$650', '$1,050', 'Set price']);
  await fits(tech); await tech.screenshot({ path: '.garage-qa/quick-list.png' });
  // A request that got lost is fetched again by itself. Photo, price and the answer are on one phone screen.
  await answers.getByRole('link', { name: /Mazda 3 2021/ }).click();
  await tech.getByRole('heading', { name: 'Your signal is weak' }).waitFor(); await tech.getByText('The customer didn’t add any photos.').waitFor();
  assert.equal(await tech.locator('.app-dock').isVisible(), false);
  const approve = await bar.getByRole('button', { name: 'Approve $485' }).boundingBox(); assert.ok(approve.y + approve.height < 844, 'Approve shows without scrolling');
  await fits(tech); await tech.screenshot({ path: '.garage-qa/quick-request.png' });
  // One tap approves. Nothing asks for a day or time. Then the next customer is one tap away.
  await bar.getByRole('button', { name: 'Approve $485' }).click();
  await tech.getByText('$485 sent for the Mazda 3 2021.', { exact: false }).waitFor();
  assert.deepEqual(commands[0].body, { action: 'quote', payload: { scope_summary: 'Repair: Front bumper.', total_price_cents: 48500 } });
  assert.equal(await tech.locator('input[type="datetime-local"], input[type="date"]').count(), 0);
  assert.equal(await tech.getByRole('button', { name: /^Approve/ }).count(), 0); await tech.getByRole('region', { name: 'Your price' }).getByText('$485').waitFor(); assert.equal(commands.length, 1);
  await bar.getByRole('link', { name: 'Next request: Toyota Corolla 2020' }).click();
  // Another price needs one tap on a reason.
  await bar.getByRole('button', { name: 'Approve $650' }).waitFor(); await tech.getByRole('button', { name: 'Change price' }).click();
  await tech.getByRole('button', { name: '$50 more' }).click(); await tech.getByRole('button', { name: '$50 more' }).click();
  await tech.getByRole('radio', { name: 'Worse than selected' }).check();
  await fits(tech); await tech.screenshot({ path: '.garage-qa/quick-change.png' });
  await tech.getByRole('button', { name: 'Send $750' }).click(); await tech.getByText('$750 sent for the Toyota Corolla 2020.', { exact: false }).waitFor();
  assert.deepEqual(commands[1].body.payload, { scope_summary: 'Repair: Left front guard.', total_price_cents: 75000, estimate_reason: 'Worse than selected', estimate_reason_code: 'more_damage' });
  // A lost answer: trying again never sends a second price. A photo that can't be shown never blocks the answer.
  await bar.getByRole('link', { name: 'Next request: Hyundai i30 2019' }).click(); await tech.getByText('This photo didn’t load.', { exact: false }).nth(1).waitFor();
  loseNext = true; await bar.getByRole('button', { name: 'Approve $1,050' }).click();
  await bar.getByRole('button', { name: 'Try now' }).click();
  await tech.getByText('$1,050 sent for the Hyundai i30 2019.', { exact: false }).waitFor();
  assert.deepEqual(commands[2], commands[3]);
  // No estimate: the technician sets the price. Or can't do it.
  await bar.getByRole('link', { name: 'Next request: Ford Ranger 2022' }).click(); await bar.getByRole('button', { name: 'Set your price' }).waitFor();
  assert.equal(await bar.getByRole('button', { name: /^Approve/ }).count(), 0);
  await bar.getByRole('button', { name: 'Can’t do it' }).click(); await bar.getByRole('button', { name: 'Yes, decline' }).click();
  await tech.getByText('You declined the Ford Ranger 2022.').waitFor(); assert.equal(await tech.getByRole('button', { name: 'Set your price' }).count(), 0);
  // Back in the list: sent prices wait for the customer. Without a signal the list says so and catches up by itself.
  listDown = true; await tech.getByRole('link', { name: 'Back to your jobs' }).click();
  await tech.getByRole('heading', { name: 'Your signal is weak' }).waitFor(); assert.ok(listTries >= 1); listDown = false;
  const sentPrices = tech.getByRole('region', { name: 'Waiting for the customer' }); await sentPrices.getByRole('link', { name: /Mazda 3 2021.*Price sent.*\$485/ }).waitFor();
  assert.equal(await sentPrices.getByRole('link').count(), 3); assert.equal(await answers.count(), 0); await fits(tech);

  // The customer sees the technician and the price straight away, and chooses.
  await customer.bringToFront(); await customer.goto(`${origin}/care/journey/${id}`);
  const quote = customer.getByRole('article', { name: 'Quote from Coastline Paint Repair' });
  await quote.getByText('You agree on it together after you book').waitFor(); await fits(customer); await quote.screenshot({ path: '.garage-qa/quick-customer-quote.png' });
  // On a phone with the browser's own bars, the way to book shows above the menu without scrolling.
  await customer.setViewportSize({ width: 390, height: 664 }); await customer.evaluate(() => scrollTo(0, 0));
  const yes = await customer.getByRole('button', { name: 'Yes, book Coastline Paint Repair' }).boundingBox(), dock = await customer.locator('.app-dock').boundingBox();
  assert.ok(yes.y + yes.height < dock.y, 'the book button shows without scrolling'); await customer.setViewportSize({ width: 390, height: 844 });
  await quote.getByRole('button', { name: 'Book Coastline Paint Repair' }).click();
  await customer.getByLabel('Service street address').fill('1 Test Street');
  const theirTime = customer.locator('#time'), myTime = tech.locator('#time');
  // The times can't be loaded: the customer can still suggest a day and time, and what they typed stays when the times arrive.
  timesDown = 503; await customer.getByRole('button', { name: 'Continue to day and time' }).click();
  await theirTime.getByText('You don’t have to wait: suggest a day and time yourself.', { exact: false }).waitFor();
  await theirTime.getByRole('button', { name: 'Suggest this time' }).waitFor(); await fits(customer); await theirTime.screenshot({ path: '.garage-qa/quick-time-down.png' });
  await theirTime.getByLabel('Day').fill('2027-01-16'); timesDown = 0; await customer.clock.runFor(9000);
  await theirTime.getByRole('button', { name: /^Wed 13 Jan, 9:00 am to 12:00 pm/ }).waitFor(); assert.equal(await theirTime.getByLabel('Day').inputValue(), '2027-01-16');
  // This device may no longer open them: say so, with a way on.
  timesDown = 403; await customer.reload(); await theirTime.getByText('Your sign-in on this device may have changed.', { exact: false }).waitFor(); await theirTime.screenshot({ path: '.garage-qa/quick-time-refused.png' });
  timesDown = 0; await theirTime.getByRole('button', { name: 'Open this page again' }).click();
  await theirTime.getByText('it’s yours once you’ve paid.', { exact: false }).waitFor(); await theirTime.getByRole('listitem').filter({ hasText: 'Tap a free time' }).waitFor();
  await customer.getByRole('region', { name: 'Messages' }).getByLabel('Your message').waitFor();
  assert.equal(await customer.getByText('Skycar confirms').count(), 0); assert.equal(await customer.getByRole('button', { name: /^Pay/ }).count(), 0);
  await theirTime.getByRole('button', { name: /^Wed 13 Jan, 9:00 am to 12:00 pm/ }).waitFor(); await fits(customer); await theirTime.screenshot({ path: '.garage-qa/quick-time-suggest.png' });
  // Their own time: Adelaide time, whatever the phone's clock says. A lost answer is sent again unchanged.
  await theirTime.getByRole('button', { name: 'None of these suit me' }).click();
  await theirTime.getByRole('button', { name: 'Suggest this time' }).click(); await theirTime.getByText('Choose a day.').waitFor();
  await theirTime.getByLabel('Day').fill('2027-01-12'); await theirTime.getByLabel('Start').selectOption('09:00');
  await theirTime.getByRole('button', { name: 'Suggest this time' }).click(); await theirTime.getByText('That time has already passed.', { exact: false }).waitFor(); assert.equal(times.length, 0);
  await theirTime.getByLabel('Day').fill('2027-01-16'); await theirTime.getByLabel('Start').selectOption('10:30');
  loseNext = true; await theirTime.getByRole('button', { name: 'Suggest this time' }).click();
  await theirTime.getByRole('button', { name: 'Try now' }).click(); await theirTime.getByText('You suggested', { exact: true }).waitFor();
  assert.deepEqual(times[0], times[1]); assert.equal(times[0].command.starts_at, '2027-01-16T00:00:00.000Z'); assert.equal(times[0].command.ends_at, '2027-01-16T03:00:00.000Z');
  await theirTime.getByRole('heading', { name: 'Waiting for Coastline Paint Repair to say yes' }).waitFor(); await theirTime.getByText('You can’t pay just yet.', { exact: false }).waitFor(); await theirTime.getByRole('listitem').filter({ hasText: /^3You pay \$[\d.,]+. The Pay button opens here by itself$/ }).waitFor();
  await theirTime.getByText('Don’t want to wait?', { exact: false }).waitFor(); await fits(customer); await theirTime.screenshot({ path: '.garage-qa/quick-time-waiting.png' });
  await theirTime.getByText('We expect an answer by 11:30 am.', { exact: false }).waitFor(); assert.equal(await theirTime.getByRole('button', { name: /^Accept/ }).count(), 0);

  // The technician sees it on the job, and suggests another one with a longer time.
  await tech.bringToFront(); await tech.goto(`${origin}/technician/jobs/${id}`);
  await tech.getByRole('heading', { name: 'The customer picked you' }).waitFor();
  await myTime.getByText('The customer suggests', { exact: true }).waitFor(); await myTime.getByText('Sat 16 Jan, 10:30 am to 1:30 pm').waitFor(); await fits(tech); await myTime.screenshot({ path: '.garage-qa/quick-time-answer.png' });
  await myTime.getByRole('button', { name: 'Suggest another time' }).click(); await myTime.getByRole('button', { name: 'Choose another day or time' }).click();
  await myTime.getByLabel('Day').fill('2027-01-15'); await myTime.getByLabel('Start').selectOption('08:00'); await myTime.getByLabel('How long it takes').selectOption({ label: '4 hours' }); await fits(tech);
  await myTime.getByRole('button', { name: 'Suggest this time' }).click(); await myTime.getByText('Waiting for the customer to answer.').waitFor();

  // It appears on the customer's open page by itself. Accepting books it, and paying is next.
  await customer.bringToFront(); await customer.clock.runFor(9000);
  await theirTime.getByText('Coastline Paint Repair suggests').waitFor(); await theirTime.getByText('Fri 15 Jan, 8:00 am to 12:00 pm').waitFor(); await theirTime.screenshot({ path: '.garage-qa/quick-time-accept.png' });
  await theirTime.getByRole('button', { name: 'Accept 8:00 am' }).click();
  await customer.getByRole('heading', { name: 'Last step: pay to secure your booking' }).waitFor(); await customer.getByRole('button', { name: /pay/i }).first().waitFor(); assert.equal(await theirTime.count(), 0);
  await customer.screenshot({ path: '.garage-qa/quick-pay.png' });
  await tech.bringToFront(); await tech.clock.runFor(9000);
  await tech.getByRole('heading', { name: 'Booking confirmed' }).waitFor(); assert.equal(await myTime.count(), 0);
  // One of the free times instead: booked with one tap, and paying is next, without waiting for a yes. A lost answer books it once.
  state = 'booking_requested'; agreed = null; offer = null; times.length = 0; await customer.bringToFront(); await customer.reload();
  loseNext = true; await theirTime.getByRole('button', { name: /^Wed 13 Jan, 9:00 am to 12:00 pm/ }).click(); await theirTime.getByRole('button', { name: 'Try now' }).click();
  await customer.getByRole('heading', { name: 'Pay to keep your time' }).waitFor(); await customer.getByText('to keep your time. After that, others can book it.', { exact: false }).waitFor(); await customer.getByRole('button', { name: /pay/i }).first().waitFor();
  assert.deepEqual(times[0], times[1]); assert.deepEqual([times[0].command.action, times[0].command.starts_at], ['book', suggestions[0].starts_at]); await fits(customer); await customer.screenshot({ path: '.garage-qa/quick-pay-now.png' });
  await customer.getByText('It’s confirmed once you’ve paid.', { exact: false }).waitFor();
  // Not paid within the hour: the page says so, offers the times again and has no Pay button for a time that is gone.
  state = 'booking_requested'; agreed = null; held = null; offer = null; paying = { status: 'awaiting_payment', amount_cents: 61400, held_at: null };
  events = ['booking_confirmed', 'booking_released'].map((type, index) => ({ type, occurred_at: iso(index) })); await customer.reload();
  await customer.getByText('Your time wasn’t paid within the hour', { exact: false }).waitFor(); await theirTime.getByRole('button', { name: /^Wed 13 Jan, 9:00 am/ }).waitFor();
  assert.equal(await customer.getByRole('button', { name: /^Pay / }).count(), 0); await fits(customer); await customer.screenshot({ path: '.garage-qa/quick-let-go.png' });
  state = 'cancellation_requested'; await customer.reload(); await customer.getByRole('heading', { name: 'Cancellation requested' }).waitFor(); assert.equal(await customer.getByRole('button', { name: /^Pay / }).count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: four requests answered from one list → customer chooses → both agree on a time in Adelaide time → booked and ready to pay (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
