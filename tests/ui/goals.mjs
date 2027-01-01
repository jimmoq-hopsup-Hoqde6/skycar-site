// The goal lists: badges unlock, locked ones show what is next, and My Jobs and the job inbox point there (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3287, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account }, errors = [];
  const open = async () => { const page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message)); return page; };
  const fits = async page => { for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };
  const refuse = (status, message) => ({ status, json: { error: { message } } });

  // ---- Customer ----
  let facts = { cars: 1, jobs: 1, services: 1, ratings: 0, saved: 0 }, answer = null;
  const page = await open();
  await page.route('**/api/v1/**', route => route.fulfill(refuse(503, 'Not in this test.')));
  await page.route('**/api/v1/garage/vehicles?*', route => route.fulfill({ json: { data: { items: [], nextCursor: null }, meta: { accountId: account } } }));
  await page.route('**/api/v1/garage/guest-bookings', route => route.fulfill({ headers, json: { data: { waiting: [], added: [] } } }));
  await page.route('**/api/v1/care/requests?*', route => route.fulfill({ json: { data: { items: [], next_cursor: null, evaluated_at: '2026-12-31T00:00:00Z' } } }));
  await page.route('**/api/v1/garage/goals', route => route.fulfill(answer ?? { headers, json: { data: facts } }));
  await page.goto(`${origin}/garage/jobs`);
  const card = page.locator('.goals-card');
  await card.getByText('New badge: First Shine').waitFor(); await card.getByText('2 of 6 unlocked').waitFor();
  await fits(page); await page.screenshot({ path: `${shots}/goals-my-jobs.png`, fullPage: true });
  await card.click();
  await page.getByRole('heading', { name: 'Your goals' }).waitFor();
  const next = page.getByRole('region', { name: 'Rate a technician after a job' });
  await next.getByText('Every honest rating counts, high or low.').waitFor();
  assert.equal(await next.getByRole('link', { name: 'Open My Jobs' }).getAttribute('href'), '/garage/jobs');
  assert.equal(await page.getByText('New badge', { exact: true }).count(), 2);
  assert.equal(await page.locator('.goals-list li').count(), 6); assert.equal(await page.locator('.goals-list li[data-locked]').count(), 4);
  await page.locator('.goals-list li', { hasText: 'Skycar Regular' }).getByText('1 of 5').waitFor();
  await fits(page); await page.screenshot({ path: `${shots}/goals-customer.png`, fullPage: true, style: '.app-dock{display:none}' });
  await page.reload(); await page.getByText('2 of 6').waitFor();
  assert.equal(await page.getByText('New badge', { exact: true }).count(), 0, 'a badge is new once');
  await page.goto(`${origin}/garage/jobs`); await card.getByText('Next: Rate a technician after a job').waitFor();

  facts = { cars: 1, jobs: 9, services: 2, ratings: 3, saved: 1 };
  await page.goto(`${origin}/garage/goals`); await page.getByRole('heading', { name: 'Every badge is yours' }).waitFor();
  answer = refuse(503, 'Your goals could not be loaded. Please try again.');
  await page.reload(); await page.getByRole('alert').getByText('could not be loaded').waitFor();
  answer = null; await page.getByRole('button', { name: 'Try again' }).click(); await page.getByRole('heading', { name: 'Every badge is yours' }).waitFor();
  answer = refuse(403, 'x'); await page.reload(); await page.getByText('Sign in with your customer account to see these goals.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Sign in', exact: true }).getAttribute('href'), '/auth/sign-in?next=%2Fgarage%2Fgoals');
  await page.goto(`${origin}/garage/jobs`); await page.getByRole('heading', { name: 'No requests yet' }).waitFor(); await page.waitForLoadState('networkidle');
  assert.equal(await card.count(), 0, 'My Jobs works without it');

  // ---- Technician ----
  const tech = await open();
  await tech.route('**/api/v1/technician/**', route => route.fulfill(refuse(503, 'Not in this test.')));
  await tech.route('**/api/v1/technician/goals', route => route.fulfill({ headers, json: { data: { photo: 1, hours: 5, jobs: 14, ratings: 9 } } }));
  await tech.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { jobs: [], has_more: false,
    profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Panel Care', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' } } } }));
  await tech.goto(`${origin}/technician/jobs`);
  await tech.getByText('New badge: Skycar Ten').waitFor(); await fits(tech);
  await tech.locator('.goals-card').screenshot({ path: `${shots}/goals-inbox.png` });
  await tech.locator('.goals-card').click();
  await tech.getByRole('region', { name: 'Finish 50 jobs' }).getByText('Unlocks “Skycar Silver” · 14 of 50').waitFor();
  assert.equal(await tech.locator('.goals-list li[data-locked]').count(), 2);
  await fits(tech); await tech.screenshot({ path: `${shots}/goals-technician.png`, fullPage: true });

  assert.deepEqual(errors, []);
  console.log('PASS: goals unlock badges for customers and technicians, and the job pages point to them.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
