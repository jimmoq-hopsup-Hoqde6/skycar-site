// A technician's week on a phone: jobs and pay at a glance, blocking in one tap, and the usual hours and Google panel next door
// (mock API with made-up jobs; the rules are tested in the database suite).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3241, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.clock.install({ time: Date.parse('2027-02-01T21:00:00Z') }); // Tuesday 2 February 2027, 7:30 am in Adelaide
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account };
  const uuid = n => `dddddddd-dddd-4ddd-8ddd-${String(n).padStart(12, '0')}`, googleId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const date = n => new Date(Date.UTC(2027, 1, 1 + n)).toISOString().slice(0, 10); // 0 is Monday 1 February 2027
  const today = date(1);
  const made = (n, on, kind, starts, ends, vehicle, place, needs, pay_cents = null, paid = null, more = {}) => [on, { id: uuid(n), kind, service: 'repair', needs, package: null, vehicle, place, starts, ends, pay_cents, paid, ...more }];
  let jobs = [
    made(1, 0, 'done', '09:00', '12:00', 'Toyota Corolla', 'Unley', ['paint'], 47500, 'sent'),
    made(2, 1, 'booked', '09:00', '12:00', 'Mazda CX-5', 'Norwood', ['paint'], 65000, 'held'),
    made(3, 1, 'booked', '13:00', '16:00', 'Hyundai i30', 'Prospect', ['dent', 'paint'], 75000, 'held'),
    made(4, 2, 'booked', '10:00', '14:00', 'Ford Ranger', 'Glenelg', ['dent'], 60000, 'waiting'),
    made(5, 3, 'offered', '13:00', '15:00', 'Kia Sportage', '5067', ['paint']),
    made(6, 4, 'booked', '08:00', '11:00', 'Tesla Model Y', 'Burnside', null, 32000, 'held', { service: 'cleaning', package: 'full_detail' }),
  ];
  let blocks = [], published = true, fail = '', denied = false, lost = false, untimed = [uuid(9)], requests = 2, terms = { gst: false, ready: true, reserve_percent: null };
  const sent = [], asked = [];
  const cut = (hours, taken) => taken.reduce((open, b) => open.flatMap(o => [{ starts: o.starts, ends: b.starts < o.ends ? b.starts : o.ends }, { starts: b.ends > o.starts ? b.ends : o.starts, ends: o.ends }].filter(s => s.starts < s.ends)), hours);
  const answer = monday => ({ today, monday, published, untimed, requests, terms, days: Array.from({ length: 7 }, (_, i) => {
    const day = new Date(Date.parse(monday) + i * 864e5).toISOString().slice(0, 10), works = published && i < 5;
    const taken = blocks.filter(b => b.from <= day && day <= b.to).map(b => ({ id: b.id, source: b.source ?? 'skycar', starts: b.starts ?? '00:00', ends: b.ends ?? '24:00' }));
    const own = jobs.filter(([n]) => date(n) === day).map(([, job]) => job);
    return { date: day, works, blocks: taken, jobs: own, open: day < today ? [] : cut(works ? [{ starts: '08:00', ends: '17:00' }] : [], [...taken, ...own.filter(j => !['offered', 'done'].includes(j.kind))]) };
  }) });
  await page.route('**/api/v1/technician/calendar?**', route => {
    const monday = new URL(route.request().url()).searchParams.get('week');
    asked.push(monday);
    if (denied) return route.fulfill({ status: 401, headers, json: { error: { message: 'Sign in with your linked technician account.', retryable: false } } });
    if (fail) return route.fulfill({ status: 503, headers, json: { error: { message: fail, retryable: true } } });
    if (route.request().method() === 'POST') {
      assert.equal(route.request().headers()['x-skycar-account'], account);
      const c = route.request().postDataJSON(); sent.push(c);
      const near = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
      if (c.action === 'block') { if (!blocks.some(b => b.id === c.id)) blocks.push(c); }
      else blocks = blocks.flatMap(b => b.id !== c.id ? [b] : c.date === null ? [] : [{ ...b, to: near(c.date, -1) }, { ...b, id: crypto.randomUUID(), from: near(c.date, 1) }].filter(x => x.from <= x.to));
      if (lost) { lost = false; return route.abort('failed'); }
    }
    return route.fulfill({ headers, json: { data: answer(monday) } });
  });
  const fits = async () => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };
  const shoot = (name, full = false) => page.screenshot({ path: `${shots}/${name}.png`, fullPage: full });
  const main = page.getByRole('main'), button = name => main.getByRole('button', { name, exact: true });
  const day = name => main.getByRole('listitem', { name, exact: true }), pay = main.getByRole('region', { name: 'Your pay this week' });
  const [monday, tuesday, wednesday, thursday, friday, saturday] = ['Monday 1 February', 'Tuesday 2 February', 'Wednesday 3 February', 'Thursday 4 February', 'Friday 5 February', 'Saturday 6 February'];

  // The bar at the bottom opens it, and it is the same on every technician page.
  await page.goto(`${origin}/technician/availability`);
  const dock = page.getByRole('navigation', { name: 'Technician pages' });
  assert.deepEqual(await dock.getByRole('link').allInnerTexts(), ['Jobs', 'Calendar', 'Payouts', 'Profile']);
  await dock.getByRole('link', { name: 'Calendar' }).click();
  await page.getByRole('heading', { name: 'February 2027' }).waitFor();
  assert.equal(await dock.getByRole('link', { name: 'Calendar' }).getAttribute('aria-current'), 'page');

  // The week: pay first, then every job with time, work, car, suburb and pay.
  await pay.getByText('$2,795').waitFor();
  await pay.getByText('5 jobs').waitFor();
  await pay.getByText('You keep your full price. Customers pay our fee on top. $600 of this hasn’t been paid yet.').waitFor();
  assert.equal((await day(tuesday).getByRole('link').first().innerText()).replace(/\s+/g, ' '), '9 am to 12 pm Scratch repair Mazda CX-5 Norwood $650 Customer paid');
  assert.equal(await day(tuesday).getByRole('link').first().getAttribute('href'), `/technician/jobs/${uuid(2)}`);
  assert.equal(await day(monday).isVisible(), false, 'today comes first; earlier days open with a tap');
  await button(`Go to ${monday}, 1 job`).click();
  await day(monday).getByText('Sent to you').waitFor();
  assert.equal(await day(monday).getByRole('button').count(), 0, 'a day that is over can’t be blocked');
  await day(wednesday).getByText('Not paid yet').waitFor();
  await day(thursday).getByText('Time you offered').waitFor();
  await day(thursday).getByText('Postcode 5067').waitFor();
  await day(friday).getByText('Full detail').waitFor();
  await day(saturday).getByText('Day off').waitFor();
  assert.equal(await main.getByRole('link', { name: 'Set a time' }).getAttribute('href'), `/technician/jobs/${uuid(9)}`);
  await main.getByText('2 customers want a price').waitFor();
  await fits();
  await main.getByText('Earlier this week').click(); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(700);
  await shoot('technician-week'); await shoot('technician-week-full', true);

  // Terms: GST, the warranty reserve and payouts that aren't set up.
  terms = { gst: true, ready: false, reserve_percent: 10 };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await pay.getByText('5 jobs · GST included, after the 10% kept for your warranty reserve').waitFor();
  assert.equal(await pay.getByText('You keep your full price').count(), 0);
  await pay.getByRole('link', { name: 'Set up your payouts to get paid' }).waitFor();
  terms = { gst: false, ready: true, reserve_percent: null };

  // One tap blocks a day, one tap opens it again. Booked work is pointed out, not changed.
  await button(`Block ${thursday}`).click();
  await main.getByText(`${thursday} is blocked.`).waitFor();
  assert.deepEqual({ ...sent.at(-1), id: '' }, { action: 'block', from: date(3), to: date(3), starts: null, ends: null, id: '' });
  await day(thursday).getByText('You offered a customer a time you’ve now blocked.').waitFor();
  await button(`Open ${thursday} again`).click();
  await main.getByText(`${thursday} is open again.`).waitFor();
  await button(`Block ${wednesday}`).click();
  await day(wednesday).getByText('Your Skycar booking this day still stands.').waitFor();
  await day(wednesday).getByText('Ford Ranger').waitFor();
  await button(`Open ${wednesday} again`).click();
  await day(wednesday).getByText('8 am to 10 am').waitFor();

  // Part of a day, from the free time itself.
  await button(`Block a time on ${friday}, free 11 am to 5 pm`).click();
  assert.deepEqual([await day(friday).getByLabel('From').inputValue(), await day(friday).getByLabel('To', { exact: true }).inputValue()], ['11:00', '17:00']);
  await day(friday).getByLabel('To', { exact: true }).fill('10:00');
  await button('Block this time').click();
  await main.getByText('The finish must be after the start.').waitFor();
  await day(friday).getByLabel('To', { exact: true }).fill('14:00');
  await button('Block this time').click();
  await day(friday).getByText('2 pm to 5 pm').waitFor();
  blocks.push({ id: googleId, source: 'google', from: date(3), to: date(3), starts: '08:00', ends: '10:30' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await day(thursday).getByText('Busy in your Google Calendar').waitFor();
  assert.equal(await day(thursday).getByRole('button', { name: /^Open .* again$/ }).count(), 0, 'Google times change in Google');
  await fits();
  await day(thursday).scrollIntoViewIfNeeded(); await page.evaluate(() => scrollTo(0, 0)); await button(`Go to ${thursday}`).click(); await page.waitForTimeout(900);
  await shoot('technician-week-blocked');
  await button(`Open ${friday}, 11 am to 2 pm again`).click();
  await day(friday).getByText('11 am to 5 pm').waitFor();

  // A lost reply: the same tap again must not block twice. A plain failure keeps the week and says so.
  lost = true;
  const before = blocks.length;
  await button(`Block ${friday}`).click();
  await main.getByRole('alert').waitFor();
  await button(`Block ${friday}`).click();
  await day(friday).getByText('Blocked all day').waitFor();
  assert.equal(blocks.length, before + 1); assert.equal(sent.at(-1).id, sent.at(-2).id);
  fail = 'Please retry.';
  await button(`Open ${friday} again`).click();
  await main.getByText('Please retry.').waitFor();
  await day(friday).getByText('Blocked all day').waitFor();
  fail = '';

  // Week by week: arrows, a swipe, and back to today. A scroll is not a swipe.
  await button('Week after').click();
  await day('Monday 8 February').waitFor();
  await pay.getByText('No jobs booked this week yet').waitFor();
  await page.waitForTimeout(300); await page.evaluate(() => scrollTo(0, 0)); await shoot('technician-week-empty');
  const swipe = (x, y) => page.evaluate(([x, y]) => {
    const target = document.querySelector('.week-page'), at = (clientX, clientY) => new Touch({ identifier: 1, target, clientX, clientY });
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [at(200, 400)], changedTouches: [at(200, 400)] }));
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [at(200 + x, 400 + y)] }));
  }, [x, y]);
  await swipe(-90, 200);
  await day('Monday 8 February').waitFor();
  await swipe(-120, 10);
  await day('Monday 15 February').waitFor();
  await swipe(120, 10);
  await day('Monday 8 February').waitFor();
  await button('Today').click();
  await day(tuesday).getByText('Today').waitFor();
  assert.equal(await button('Today').count(), 0);
  await button('Week before').click();
  await page.getByRole('heading', { name: 'January 2027' }).waitFor();
  await pay.getByText('No Skycar jobs that week').waitFor();
  await button('Today').click();

  // A holiday across weeks also shows in the other week.
  await button('Block several days').click();
  await main.getByLabel('First day').fill(date(7)); await main.getByLabel('Last day').fill(date(11));
  await button('Block these days').click();
  await main.getByText('Mon 8 Feb to Fri 12 Feb is blocked.').waitFor();
  await button('Week after').click();
  await day('Friday 12 February').getByText('Blocked all day').waitFor();
  await button('Today').click();

  // No usual hours yet, and signed out: nothing private stays on screen.
  published = false; jobs = []; blocks = []; untimed = []; requests = 0;
  await page.reload();
  await main.getByText('Set your usual hours and customers can book you.').waitFor();
  assert.equal(await main.getByRole('button', { name: /^Block/ }).count(), 0);
  denied = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await main.getByRole('link', { name: 'Sign in as a technician' }).waitFor();
  assert.equal(await pay.count(), 0);

  // Usual hours are on their own page, in two taps.
  let week = [], revision = 0;
  await page.route('**/api/v1/technician/availability', route => {
    if (route.request().method() === 'PUT') { week = route.request().postDataJSON().weekly_windows; revision++; return route.fulfill({ headers, json: { data: { revision, replayed: false } } }); }
    return route.fulfill({ headers, json: { data: { timezone: 'Australia/Adelaide', revision, weekly_windows: week, exceptions: [], evaluated_at: new Date().toISOString() } } });
  });
  let google = { available: false, practice: false, connection: null };
  const actions = [];
  await page.route('**/api/v1/technician/google-calendar', route => {
    if (route.request().method() === 'POST') {
      const { action } = route.request().postDataJSON(); actions.push(action);
      if (action === 'connect') google = { ...google, connection: { status: 'connected', practice: true, checked_at: '2027-02-01T01:00:00Z' } };
      if (action === 'disconnect') google = { ...google, connection: null };
    }
    return route.fulfill({ headers, json: { data: google } });
  });
  await page.goto(`${origin}/technician/availability`);
  await page.getByRole('button', { name: 'Use weekdays, 8 am to 4 pm' }).click();
  await page.getByRole('button', { name: 'Save hours' }).click();
  await page.getByText('Hours saved.').waitFor();
  assert.equal(week.length, 5);
  assert.equal(await page.getByRole('link', { name: 'See your jobs and block days in your calendar' }).getAttribute('href'), '/technician/calendar');

  // Google Calendar: hidden while it is off, then connected, needing permission again, and disconnected.
  const panel = page.getByRole('region', { name: 'Google Calendar', exact: true });
  assert.equal(await panel.count(), 0);
  google = { available: true, practice: true, connection: null };
  await page.goto(`${origin}/technician/availability?google=partial`);
  await panel.getByText('Skycar needs both permissions.').waitFor();
  assert.equal(new URL(page.url()).search, '');
  await fits();
  await panel.screenshot({ path: `${shots}/google-calendar-connect.png` });
  await panel.getByRole('button', { name: 'Connect Google Calendar' }).click();
  await panel.getByText('Connected. Last checked').waitFor();
  await panel.screenshot({ path: `${shots}/google-calendar-connected.png` });
  await panel.getByRole('button', { name: 'Check now' }).click();
  await panel.getByText('Checked.').waitFor();
  google.connection.status = 'reconnect';
  await page.reload();
  await panel.getByText('Google needs your permission again.').waitFor();
  await panel.getByRole('button', { name: 'Reconnect' }).waitFor();
  google.available = false;
  await page.reload();
  await panel.getByText('switched off in Skycar for now').waitFor();
  assert.equal(await panel.getByRole('button').count(), 1);
  page.once('dialog', dialog => dialog.accept());
  await panel.getByRole('button', { name: 'Disconnect' }).click();
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(actions, ['connect', 'check', 'disconnect']);
  assert.deepEqual(errors, []);
  console.log('PASS: the week with pay and every job, one-tap block and open, part days, holidays, swipes, safe retries, the bar at the bottom, usual hours and the Google Calendar panel (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
