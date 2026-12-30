// "Rewards coming soon": hidden by default, one card on the first page, and a sign-up that says what happened. Mocked API only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const servers = [];
const start = async (port, teaser) => {
  servers.push(spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'staging', VEHICLE_LOOKUP: 'practice', REWARDS_TEASER: teaser } }));
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) return origin; } catch { /* starting */ } await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('test server must start');
};
let browser;
try {
  const hidden = await start(3281, '');
  for (const path of ['/', '/privacy']) assert.doesNotMatch(await (await fetch(hidden + path)).text(), /rewards/i, `${path} says nothing while it is off`);
  const origin = await start(3282, 'on');
  assert.match(await (await fetch(`${origin}/privacy`)).text(), /hear about Skycar rewards/);

  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), errors = [], sent = [];
  page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  let reply = route => route.abort();
  await page.route('**/api/v1/early-access', route => { sent.push(route.request().postDataJSON()); return reply(route); });
  await page.goto(origin); await page.waitForLoadState('networkidle');
  const card = page.getByRole('region', { name: 'When we save, you save.' });
  assert.equal(await card.count(), 1);
  assert.doesNotMatch(await card.innerText(), /[$%]|\d/, 'no amounts or dates are promised');
  const shot = async name => { if (process.env.SHOTS) { await card.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' })); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
  for (const width of [320, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}`);
    await shot(`teaser-${width}`);
  }
  const button = card.getByRole('button', { name: 'Tell me first' });
  assert.ok((await button.boundingBox()).height >= 44, 'room to tap');
  await button.click(); assert.deepEqual(sent, [], 'an empty email is not sent');
  await card.getByLabel('Email').fill('pat@example.test');
  await button.click(); await card.getByRole('alert').getByText('Check your connection').waitFor();
  reply = route => route.fulfill({ status: 429, json: { error: { code: 'RATE_LIMITED', message: 'Please try again tomorrow.' } } });
  await button.click(); await card.getByRole('alert').getByText('Please try again tomorrow.').waitFor();
  assert.equal(await card.getByLabel('Email').inputValue(), 'pat@example.test', 'a failed try keeps what was typed');
  reply = route => route.fulfill({ json: { data: { joined: true } } });
  await button.click(); await card.getByRole('status').getByText('You’re on the list.').waitFor();
  assert.equal(await card.getByLabel('Email').count(), 0);
  assert.deepEqual(sent.at(-1), { email: 'pat@example.test' }, 'only the email is sent');
  await shot('joined');
  assert.deepEqual(errors, []);
  console.log('Rewards teaser: hidden by default, sign-up, faults and sizes passed');
} finally { await browser?.close(); for (const server of servers) server.kill(); }
