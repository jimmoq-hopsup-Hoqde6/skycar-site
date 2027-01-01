// Mocked browser acceptance: the opening, its sound setting, and the lit sign after signing in.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3241';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3241'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  { const file = await fetch(`${origin}/sounds/signature.mp3`); assert.equal(file.headers.get('content-type'), 'audio/mpeg'); assert.ok((await file.arrayBuffer()).byteLength < 150_000); }
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  // Behave like a phone that blocks sound until a touch (the test tool's own steps count as touches), and hold the
  // 4.5 second silent start so a slow test computer can't lose the race with it.
  const holdAutoStart = () => {
    const wait = window.setTimeout; window.setTimeout = (run, ms, ...rest) => wait(run, ms === 4500 ? 120000 : ms, ...rest);
    if (window.AudioContext) Object.defineProperty(AudioContext.prototype, 'state', { get: () => 'suspended' });
  };
  const open = async (path, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options }), page = await context.newPage(); await page.addInitScript(holdAutoStart);
    page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + path); return page;
  };
  const opening = page => page.getByRole('dialog', { name: 'Welcome to Skycar' });

  // Touch to start, the words arrive, and Sign in sweeps the sign-in screen into view.
  const phone = await open('/');
  await phone.getByRole('button', { name: 'Touch to start' }).click();
  await phone.getByRole('button', { name: 'Sign in' }).waitFor();
  await phone.waitForFunction(() => document.querySelectorAll('.opening-words [data-on]').length === 3 && document.querySelector('.opening').dataset.stage === 'ready');
  assert.equal(await phone.evaluate(() => document.querySelector('main').inert), true, 'the page behind the opening is out of reach');
  await opening(phone).getByRole('button', { name: 'Sign in' }).click();
  await phone.waitForURL(`${origin}/auth/sign-in`); await opening(phone).waitFor({ state: 'detached' });
  assert.equal(await phone.evaluate(() => document.querySelector('main').inert), false);

  // A failed sign-in never shows the sign; a successful one does, and still reaches the Garage.
  let accept = false;
  await phone.route('**/api/v1/auth/sign-in', route => accept ? route.fulfill({ json: { data: { redirectTo: '/garage' } } }) : route.fulfill({ status: 401, json: { error: { message: 'Email or password not recognised.' } } }));
  const signIn = async () => { await phone.getByLabel('Email').fill('pat@example.test'); await phone.getByLabel('Password').fill('synthetic password'); await phone.getByRole('button', { name: 'Sign in securely' }).click(); };
  await signIn(); await phone.getByText('Email or password not recognised.').waitFor(); assert.equal(await opening(phone).count(), 0);
  // The sign is there for under a second, so the page itself notes that it was seen: a slow test computer can look too late.
  await phone.evaluate(() => new MutationObserver(() => { if (document.querySelector('.opening[data-leaving]')?.checkVisibility()) sessionStorage.setItem('sign-seen', '1'); }).observe(document.body, { childList: true, subtree: true, attributes: true }));
  accept = true; await signIn(); await phone.waitForURL(`${origin}/garage`); await phone.waitForLoadState();
  assert.equal(await phone.evaluate(() => sessionStorage.getItem('sign-seen')), '1', 'the sign lights up after signing in');
  assert.equal(await opening(phone).isVisible(), false);
  // Only once per visit.
  await phone.goto(origin); await phone.getByRole('heading', { name: 'Your car. In good hands.' }).waitFor(); assert.equal(await opening(phone).isVisible(), false);

  // Less movement: no light show and no waiting. Turning the sound off is remembered.
  const calm = await open('/', { reducedMotion: 'reduce' });
  const sound = calm.getByRole('button', { name: 'Sound' });
  await calm.getByRole('button', { name: 'Get started' }).waitFor(); assert.equal(await sound.getAttribute('aria-pressed'), 'true');
  await sound.click(); assert.equal(await calm.evaluate(() => localStorage.getItem('skycar-sound-2')), 'off');
  await calm.getByText('Sound off', { exact: true }).waitFor();
  await calm.getByRole('button', { name: 'Get started' }).click(); await opening(calm).waitFor({ state: 'detached' });
  await calm.getByRole('link', { name: 'Sign in' }).waitFor();

  // An iPhone that mutes a page's own sounds, and whose sound was once turned off with the old setting: a touch plays it like a video.
  // A touch that comes before the app has loaded isn't lost either.
  for (const early of [false, true]) {
    const iphone = await browser.newContext({ viewport: { width: 390, height: 844 } }); await iphone.addInitScript(holdAutoStart);
    await iphone.addInitScript(() => {
      localStorage.setItem('skycar-sound', 'off'); window.played = []; window.own = 0;
      const play = HTMLMediaElement.prototype.play, start = AudioBufferSourceNode.prototype.start;
      HTMLMediaElement.prototype.play = function () { window.played.push(this); return play.call(this); };
      AudioBufferSourceNode.prototype.start = function (...when) { window.own++; return start.apply(this, when); };
    });
    const page = await iphone.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message));
    let release; const held = new Promise(resolve => { release = resolve; });
    if (early) await page.route('**/_next/static/**/*.js*', async route => { await held; await route.continue(); });
    await page.goto(origin, { waitUntil: early ? 'commit' : 'load' });
    await page.getByRole('button', { name: 'Touch to start' }).click();
    if (early) { await page.waitForFunction(() => window.played.length === 1); release(); }
    await page.waitForFunction(() => window.played[0]?.currentTime > .1); await page.locator('.opening[data-stage=ready]').waitFor();
    assert.deepEqual(await page.evaluate(() => [window.played.length, window.own, window.played[0].muted]), [1, 0, false], early ? 'early touch' : 'touch');
    await iphone.close();
  }

  // The light keeps the time of the sound, also when a phone needs a moment before it is heard, or much longer on a weak signal.
  for (const delay of [0, 600, 2200]) {
    const late = await browser.newContext({ viewport: { width: 390, height: 844 } }); await late.addInitScript(holdAutoStart);
    await late.addInitScript(delay => {
      window.lit = []; const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () { window.clip = this; return new Promise((done, failed) => setTimeout(() => play.call(this).then(done, failed), delay)); };
      const look = () => { const on = document.querySelectorAll('.opening-words [data-on]').length; while (window.lit.length < on) window.lit.push(window.clip?.currentTime ?? 0); requestAnimationFrame(look); }; look();
    }, delay);
    const page = await late.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message)); await page.goto(origin);
    await page.getByRole('button', { name: 'Touch to start' }).click(); await page.waitForFunction(() => window.lit.length === 3);
    const lit = await page.evaluate(() => window.lit);
    // A slow test computer draws few pictures a second, so a word may come a little late, but never before its note.
    [2.5, 2.9, 3.4].forEach((note, index) => assert.ok(lit[index] > note - .15 && lit[index] < note + .5, `sound ${delay} ms late: word ${index + 1} lit at ${lit[index]} of the sound`));
    await late.close();
  }

  // A second tap skips the light and sound: the buttons are there long before the opening would have finished.
  const hurried = await open('/');
  await hurried.getByRole('button', { name: 'Touch to start' }).click(); await hurried.locator('.opening[data-stage=playing]').waitFor();
  await hurried.mouse.click(195, 640); await hurried.locator('.opening[data-stage=ready]').waitFor({ timeout: 2500 });

  // A weak signal can lose the app's scripts. The opening then takes itself away, and the first page still works.
  for (const lost of ['fail', 'hang']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } }), weak = await context.newPage(); weak.setDefaultTimeout(20000);
    await weak.route('**/_next/static/**/*.js*', route => lost === 'fail' ? route.fulfill({ status: 403, body: '' }) : new Promise(() => {}));
    await weak.goto(origin, { waitUntil: 'commit' }); const cover = weak.locator('.opening'); await cover.waitFor({ state: 'attached' });
    if (lost === 'hang') { await weak.getByRole('button', { name: 'Touch to start' }).click(); assert.equal(await cover.isVisible(), true, 'slow scripts still get a moment'); }
    await cover.waitFor({ state: 'hidden', timeout: lost === 'fail' ? 4000 : 6000 });
    if (lost === 'hang') { await weak.reload({ waitUntil: 'commit' }); await cover.waitFor({ state: 'visible' }); await cover.waitFor({ state: 'hidden', timeout: 12000 }); }
    await weak.locator('.home-actions a').first().click({ noWaitAfter: true }); await weak.waitForURL(url => url.pathname !== '/', { waitUntil: 'commit' });
    await weak.unrouteAll({ behavior: 'ignoreErrors' }); await context.close();
  }

  // Other pages open straight away, and nothing needs the sound or the 3D picture to work.
  const direct = await open('/care/request'); assert.equal(await opening(direct).isVisible(), false);
  const basic = await browser.newContext(); await basic.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; delete window.AudioContext; });
  await basic.addInitScript(holdAutoStart); const plain = await basic.newPage(); plain.on('pageerror', error => errors.push(error.message));
  await plain.goto(origin); await plain.locator('.opening[data-plain]').waitFor(); await plain.getByRole('button', { name: 'Touch to start' }).click();
  await plain.getByRole('button', { name: 'Get started' }).click(); await opening(plain).waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Opening checks passed.');
} finally { await browser?.close(); server.kill(); }
