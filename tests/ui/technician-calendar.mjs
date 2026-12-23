// A technician blocks days and times on a phone, and opens them again (mock API; the rules are tested in the database suite).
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const headers = { 'X-Skycar-Account': 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
  const jobId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', googleId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const date = n => new Date(Date.UTC(2027, 1, 1 + n)).toISOString().slice(0, 10); // Monday 1 February 2027
  let week = [], revision = 0, blocks = [], fail = '', lost = false;
  const sent = [];
  const cut = (hours, taken) => taken.reduce((open, b) => open.flatMap(o => [{ starts: o.starts, ends: b.starts < o.ends ? b.starts : o.ends }, { starts: b.ends > o.starts ? b.ends : o.starts, ends: o.ends }].filter(s => s.starts < s.ends)), hours);
  const calendar = days => ({ today: date(0), published: revision > 0, days: Array.from({ length: days }, (_, n) => {
    const works = week.some(w => w.weekday === n % 7 + 1);
    const taken = blocks.filter(b => b.from <= date(n) && date(n) <= b.to).map(b => ({ id: b.id, source: b.source ?? 'skycar', starts: b.starts ?? '00:00', ends: b.ends ?? '24:00' }));
    const jobs = n === 2 ? [{ id: jobId, kind: 'booked', starts: '09:00', ends: '12:00' }] : n === 3 ? [{ id: jobId, kind: 'offered', starts: '13:00', ends: '15:00' }] : [];
    return { date: date(n), works, blocks: taken, jobs, open: cut(works ? [{ starts: '08:00', ends: '16:00' }] : [], [...taken, ...jobs.filter(j => j.kind !== 'offered')]) };
  }) });
  await page.route('**/api/v1/technician/availability', route => {
    if (route.request().method() === 'PUT') { week = route.request().postDataJSON().weekly_windows; revision++; return route.fulfill({ headers, json: { data: { revision, replayed: false } } }); }
    return route.fulfill({ headers, json: { data: { timezone: 'Australia/Adelaide', revision, weekly_windows: week, exceptions: [], evaluated_at: new Date().toISOString() } } });
  });
  await page.route('**/api/v1/technician/calendar?**', route => {
    const days = Number(new URL(route.request().url()).searchParams.get('days'));
    if (fail) return route.fulfill({ status: 503, headers, json: { error: { message: fail, retryable: true } } });
    if (route.request().method() === 'POST') {
      assert.equal(route.request().headers()['x-skycar-account'], headers['X-Skycar-Account']);
      const c = route.request().postDataJSON(); sent.push(c);
      if (c.action === 'block') { if (!blocks.some(b => b.id === c.id)) blocks.push(c); }
      else blocks = blocks.flatMap(b => b.id !== c.id ? [b] : c.date === null ? [] : [{ ...b, to: date(Date.parse(c.date) / 864e5 - Date.parse(date(0)) / 864e5 - 1) }, { ...b, id: crypto.randomUUID(), from: date(Date.parse(c.date) / 864e5 - Date.parse(date(0)) / 864e5 + 1) }].filter(x => x.from <= x.to));
      if (lost) { lost = false; return route.abort('failed'); }
    }
    return route.fulfill({ headers, json: { data: calendar(days) } });
  });
  let google = { available: false, practice: false, connection: null };
  const asked = [];
  await page.route('**/api/v1/technician/google-calendar', route => {
    if (route.request().method() === 'POST') {
      const { action } = route.request().postDataJSON(); asked.push(action);
      if (action === 'connect') { google = { ...google, connection: { status: 'connected', practice: true, checked_at: '2027-02-01T01:00:00Z' } }; blocks.push({ id: googleId, source: 'google', from: date(4), to: date(4), starts: '09:00', ends: '11:00' }); }
      if (action === 'disconnect') { google = { ...google, connection: null }; blocks = blocks.filter(b => b.source !== 'google'); }
    }
    return route.fulfill({ headers, json: { data: google } });
  });
  const fits = async () => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };
  const region = page.getByRole('region', { name: 'Your calendar' });
  const day = name => region.getByRole('listitem', { name, exact: true });
  const button = name => region.getByRole('button', { name, exact: true });
  const [monday, tuesday, wednesday, thursday, saturday] = ['Monday 1 February', 'Tuesday 2 February', 'Wednesday 3 February', 'Thursday 4 February', 'Saturday 6 February'];

  // Usual hours first, in two taps.
  await page.goto(`${origin}/technician/availability`);
  await page.getByText('Save your usual hours below first.').waitFor();
  await page.getByRole('button', { name: 'Use weekdays, 8 am to 4 pm' }).click();
  await page.getByRole('button', { name: 'Save hours' }).click();
  await day(monday).getByText('Open 8 am to 4 pm').waitFor();
  assert.equal(week.length, 5);
  await day(saturday).getByText('Not a working day').waitFor();
  await day(wednesday).getByText('Skycar job').waitFor();
  await day(wednesday).getByText('Open 8 am to 9 am, 12 pm to 4 pm').waitFor();

  // One tap blocks a day, one tap opens it again.
  await button(`Block ${tuesday}`).click();
  await region.getByText(`${tuesday} is blocked.`).waitFor();
  assert.deepEqual({ ...sent.at(-1), id: '' }, { action: 'block', from: date(1), to: date(1), starts: null, ends: null, id: '' });
  await button(`Open ${tuesday} again`).click();
  await day(tuesday).getByText('Open 8 am to 4 pm').waitFor();

  // Part of a day.
  await button(`Block a time on ${monday}`).click();
  await region.getByLabel('From').fill('12:00'); await region.getByLabel('To', { exact: true }).fill('10:00');
  await button('Block this time').click();
  await region.getByText('The finish must be after the start.').waitFor();
  await region.getByLabel('To', { exact: true }).fill('14:00');
  await button('Block this time').click();
  await day(monday).getByText('Open 8 am to 12 pm, 2 pm to 4 pm').waitFor();
  blocks.push({ id: googleId, source: 'google', from: date(1), to: date(1), starts: '08:00', ends: '10:30' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await day(tuesday).getByText('Busy in your Google Calendar').waitFor();
  assert.equal(await day(tuesday).getByRole('button', { name: /^Remove/ }).count(), 0, 'Google times change in Google');
  await fits();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${shots}/technician-calendar.png`, clip: { x: 0, y: 0, width: 390, height: 1500 }, fullPage: true });
  await button(`Remove the block on ${monday}, 12 pm to 2 pm`).click();
  await day(monday).getByText('Open 8 am to 4 pm').waitFor();

  // Several days, then one of them back. Booked work is pointed out, not changed.
  await button('Block several days').click();
  await region.getByLabel('First day').fill(date(0)); await region.getByLabel('Last day').fill(date(3));
  await button('Block these days').click();
  await day(wednesday).getByText('Your Skycar booking this day still stands.').waitFor();
  await day(thursday).getByText('You offered a customer a time you’ve now blocked.').waitFor();
  await button(`Open ${wednesday} again`).click();
  await day(wednesday).getByText('Open 8 am').waitFor();
  assert.deepEqual([sent.at(-1).date, blocks.filter(b => b.source !== 'google').length], [date(2), 2]);

  // A lost reply: the same tap again must not block twice. A plain failure keeps the calendar and says so.
  lost = true;
  const friday = 'Friday 5 February', before = blocks.length;
  await button(`Block ${friday}`).click();
  await region.getByRole('alert').waitFor();
  await button(`Block ${friday}`).click();
  await day(friday).getByText('Blocked', { exact: true }).waitFor();
  assert.equal(blocks.length, before + 1); assert.equal(sent.at(-1).id, sent.at(-2).id);
  fail = 'Please retry.';
  await button(`Open ${friday} again`).click();
  await region.getByText('Please retry.').waitFor();
  await day(friday).getByText('Blocked', { exact: true }).waitFor();
  fail = '';
  await region.getByRole('button', { name: /^Show days after/ }).click();
  await day('Sunday 28 February').waitFor();

  // Google Calendar: hidden while it is off, then connected, needing permission again, and disconnected.
  const panel = page.getByRole('region', { name: 'Google Calendar', exact: true });
  assert.equal(await panel.count(), 0);
  blocks = []; google = { available: true, practice: true, connection: null };
  await page.goto(`${origin}/technician/availability?google=partial`);
  await panel.getByText('Skycar needs both permissions.').waitFor();
  assert.equal(new URL(page.url()).search, '');
  await fits();
  await panel.screenshot({ path: `${shots}/google-calendar-connect.png` });
  await panel.getByRole('button', { name: 'Connect Google Calendar' }).click();
  await panel.getByText('Connected. Last checked').waitFor();
  await day(friday).getByText('Open 8 am to 9 am, 11 am to 4 pm').waitFor();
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
  await day(friday).getByText('Open 8 am to 4 pm').waitFor();
  assert.deepEqual(asked, ['connect', 'check', 'disconnect']);
  assert.deepEqual(errors, []);
  console.log('PASS: usual hours in two taps, one-tap block and open, part days, holidays, booked work warnings, safe retries and the Google Calendar panel (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
