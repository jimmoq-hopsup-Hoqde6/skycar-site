// The "How Skycar works" film: a small link on the test and demo sites, and nothing at all anywhere else.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const start = async (port, name) => {
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: '', SUPABASE_SECRET_KEY: '' }; delete env.SKYCAR_ENV; if (name) env.SKYCAR_ENV = name;
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env }), origin = `http://127.0.0.1:${port}`;
  servers.push(server);
  for (let i = 0; i < 150; i++) { try { if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) return origin; } catch { /* starting */ } await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error(`test server ${name ?? 'without a setting'} must start`);
};
const servers = [];
let browser;
try {
  for (const [port, name] of [[3242, 'production'], [3243, undefined]]) {
    const hidden = await start(port, name);
    assert.doesNotMatch(await (await fetch(hidden)).text(), /how-it-works/, `${name}: no link`);
    for (const path of ['/how-it-works', '/how-it-works/video']) assert.equal((await fetch(hidden + path, { redirect: 'manual' })).status, 404, `${name}: ${path}`);
  }
  const origin = await start(3244, 'staging');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), errors = [], film = [];
  page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  await page.route('**/how-it-works/video', route => { film.push(route.request().url()); return route.fulfill({ status: 503 }); });
  await page.goto(origin);
  const link = page.getByRole('link', { name: 'See how it works' });
  assert.equal(await link.count(), 1); assert.ok((await link.boundingBox()).height >= 44, 'room to tap');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/first.png` });
  await link.click(); await page.getByRole('heading', { name: 'How it works', level: 1 }).waitFor();
  const player = page.locator('video');
  assert.deepEqual(await player.evaluate(video => [video.preload, video.playsInline, video.controls, video.autoplay]), ['none', true, true, false]);
  await page.getByText('is coming soon').waitFor();
  await page.waitForLoadState('networkidle');
  for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}`); }
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/film.png`, fullPage: true });
  assert.deepEqual(film, [], 'nothing of the film is downloaded before it is played');
  await player.evaluate(video => { video.play().catch(() => {}); });
  await page.getByText('The video didn’t load').waitFor();
  assert.ok(film.length > 0, 'the film is asked for once it is played');
  assert.deepEqual(errors, []);
  console.log('How it works: link, page, player and hidden sites passed');
} finally { await browser?.close(); for (const server of servers) server.kill(); }
