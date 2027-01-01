// Mocked browser acceptance: a technician's answer reaches a customer on any page, with one sound and a note that opens it (docs/REPLIES.md).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3252', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = `guest:${id}`, shots = process.env.SCREENSHOT_DIR;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3252'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const start = Date.parse('2027-01-12T03:00:00Z'), at = minutes => new Date(start + minutes * 60000).toISOString();
  const uuid = n => `${n}`.repeat(8) + '-1111-4111-8111-111111111111', expert = uuid(5);
  const errors = [];
  async function open(replies, { job = false, opening = '1', untouched = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
    await context.addInitScript(({ id, start, job, opening, untouched }) => {
      if (opening) sessionStorage.setItem('skycar-opening', opening);
      if (job && !localStorage.getItem('skycar-requests')) localStorage.setItem('skycar-requests', JSON.stringify([{ id, vehicle: 'Mazda 3 2021', at: start }]));
      // The test browser counts its own commands as taps, so a phone that is waiting for a real one is acted out.
      if (untouched) {
        let tapped = false; addEventListener('click', () => { tapped = true; }, true);
        const real = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state').get, resume = AudioContext.prototype.resume;
        Object.defineProperty(AudioContext.prototype, 'state', { get() { return tapped ? real.call(this) : 'suspended'; } });
        AudioContext.prototype.resume = function () { return tapped ? resume.call(this) : new Promise(() => {}); };
      }
      // Counts what is really heard: a sound started while the browser holds sound back would show as suspended.
      window.heard = []; const play = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) { window.heard.push(`${this.context.state}:${this.buffer.duration < 3 ? 'reply' : 'signature'}`); return play.apply(this, args); };
    }, { id, start, job, opening, untouched });
    const page = await context.newPage(); page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: start });
    const state = { replies, waiting: true, asked: 0, account: 0, fail: false, journey: { state: 'review', quotes: [] }, messages: [], readTo: 0 };
    await page.route('**/api/v1/care/replies', route => { state.account++; return route.fulfill({ json: { data: { signed_in: false, waiting: false, replies: [] } } }); });
    await page.route(`**/api/v1/care/journey/${id}/replies`, route => { state.asked++; return state.fail ? route.abort() : route.fulfill({ json: { data: { signed_in: false, waiting: state.waiting, replies: state.replies } } }); });
    await page.route(`**/api/v1/care/journey/${id}`, route => route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { id, kind: 'guest', revision: 1, request: { vehicle: 'Mazda 3 2021', service: 'repair', description: 'Scratch on the front bumper', created_at: at(0) },
      details: { name: 'Test Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' }, ...state.journey } } }));
    await page.route(`**/api/v1/care/journey/${id}/messages?*`, route => {
      if (route.request().method() === 'POST') { state.readTo = route.request().postDataJSON().up_to; state.replies = state.replies.filter(reply => reply.kind !== 'message'); }
      return route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { enabled: true, open: true, quote_id: uuid(1), unread: state.messages.filter(item => item.id > state.readTo).length, messages: state.messages } } });
    });
    const heard = () => page.evaluate(() => window.heard);
    // Nothing plays "running" until the sound has had a moment to load and start.
    const pass = async seconds => { await page.clock.runFor(seconds * 1000); await page.waitForTimeout(250); await page.clock.runFor(300); await page.waitForTimeout(150); };
    return { context, page, state, heard, pass, note: page.getByRole('region', { name: 'A technician replied' }) };
  }
  const quoteReply = (n, name, minutes) => ({ id: `quote:${uuid(n)}`, kind: 'quote', job: id, name, at: at(minutes) });
  const quote = { id: uuid(1), expert_id: expert, expert_name: 'Paint Studio', expert_description: 'Repairer', scope_summary: 'Repaint the front bumper.', total_price_cents: 52000, currency: 'AUD', status: 'issued', expires_at: at(1440), starts_at: null, ends_at: null, created_at: at(1) };
  const fits = async page => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}px`);
    const box = await page.locator('.reply-note').boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0, `note inside ${width}px`); } };
  const shot = async (page, name) => { if (shots) { await page.waitForTimeout(600); await page.screenshot({ path: `${shots}/${name}.png` }); } };

  // On another page: a quote arrives, plays once and opens.
  {
    const { context, page, state, heard, pass, note } = await open([], { job: true });
    await page.goto(`${origin}/care/start`); await page.mouse.click(4, 600); await pass(1);
    assert.equal(await note.count(), 0);
    state.replies = [quoteReply(1, 'Paint Studio', 1)];
    await pass(31);
    await note.getByText('Paint Studio sent you a quote').waitFor();
    assert.deepEqual(await heard(), ['running:reply']);
    await fits(page); await shot(page, '1-quote-on-another-page');
    // The same reply is never played again, not even on another page or after a reload.
    await pass(31); await page.reload(); await note.waitFor(); await page.mouse.click(4, 600); await pass(31);
    assert.deepEqual(await heard(), [], 'once for one reply');
    // Two more at once: one sound, one note.
    state.replies = [quoteReply(3, 'Dent Works', 3), quoteReply(2, 'Bumper Works', 2), ...state.replies];
    await pass(31);
    await note.getByText('Dent Works sent you a quote').waitFor(); await note.getByText('You have 2 more replies.').waitFor();
    assert.deepEqual(await heard(), ['running:reply']);
    // Sound off keeps the note.
    await note.getByRole('button', { name: 'Reply sound' }).click();
    state.replies = [quoteReply(4, 'Panel People', 4), ...state.replies];
    await pass(31); await note.getByText('Panel People sent you a quote').waitFor();
    assert.equal((await heard()).length, 1);
    await note.getByRole('button', { name: 'Close' }).click(); assert.equal(await note.count(), 0);
    await pass(31); assert.equal(await note.count(), 0, 'closed stays closed');
    state.replies = [quoteReply(6, 'Colour Match', 6), ...state.replies]; state.journey = { state: 'quotes_ready', quotes: [quote] };
    await pass(31);
    await note.getByRole('link', { name: 'See the quote' }).click();
    await page.waitForURL(`**/care/journey/${id}#quotes`);
    await page.getByRole('heading', { name: /^(Book|Choose) your technician$/ }).waitFor(); await pass(1);
    assert.equal(await note.count(), 0, 'opened');
    assert.equal(await page.evaluate(() => localStorage.getItem('skycar-replies').includes('Studio')), false, 'only reply numbers are kept');
    await context.close();
  }
  // Without a tap the browser holds sound back: the note works on its own and nothing plays late.
  {
    const { context, page, state, heard, pass, note } = await open([], { job: true, untouched: true });
    await page.goto(`${origin}/guarantee`); await pass(1);
    state.replies = [quoteReply(1, 'Paint Studio', 1)];
    await pass(31); await note.waitFor();
    assert.deepEqual(await heard(), []);
    await page.mouse.click(4, 600); await pass(5);
    assert.deepEqual(await heard(), [], 'not later either');
    await context.close();
  }
  // On the booking itself: the quote and the sound come together, then an open chat only plays the sound.
  {
    const { context, page, state, heard, pass, note } = await open([quoteReply(9, 'Early Quote', 0)], { job: true });
    await page.goto(`${origin}/care/journey/${id}`);
    await page.getByRole('heading', { name: 'Connecting you to available technicians' }).click(); await pass(1);
    assert.equal(await note.count(), 0, 'what is already there is not news'); assert.deepEqual(await heard(), []);
    state.replies = [quoteReply(1, 'Paint Studio', 1)]; state.journey = { state: 'quotes_ready', quotes: [quote] };
    await pass(16);
    await page.getByRole('article', { name: 'Quote from Paint Studio' }).waitFor(); await note.getByText('Paint Studio sent you a quote').waitFor();
    assert.deepEqual(await heard(), ['running:reply']); await shot(page, '2-quote-on-the-booking');
    await note.getByRole('link', { name: 'See the quote' }).click(); assert.equal(await note.count(), 0);
    await pass(1); assert.ok(await page.evaluate(() => document.getElementById('quotes').getBoundingClientRect().top < innerHeight));
    const say = (number, body) => { state.messages = [...state.messages, { id: number, sender: 'technician', body, created_at: at(number + 1) }]; state.replies = [{ id: `message:${id}:${number}`, kind: 'message', job: id, name: 'Paint Studio', at: at(number + 1) }, ...state.replies.filter(reply => reply.kind !== 'message')]; };
    say(1, 'Is the bumper cracked?');
    await pass(31); await note.getByText('Paint Studio sent you a message').waitFor(); await shot(page, '3-message');
    assert.equal((await heard()).length, 2);
    await note.getByRole('link', { name: 'Read it' }).click();
    const chat = page.getByRole('region', { name: 'Messages with Paint Studio' });
    await chat.getByRole('log').getByText('Is the bumper cracked?').waitFor(); await pass(1);
    assert.equal(state.readTo, 1);
    say(2, 'Thanks, that helps.');
    await pass(9); await chat.getByText('Thanks, that helps.').waitFor(); await pass(2);
    assert.equal((await heard()).length, 3); assert.equal(await note.count(), 0, 'an open chat needs no note');
    await pass(31); assert.equal((await heard()).length, 3);
    await context.close();
  }
  // Going easy: a hidden page and a finished job ask nothing, a failing connection is asked less and less.
  {
    const { context, page, state, pass } = await open([], { job: true });
    await page.goto(`${origin}/care/start`); await pass(1);
    const visible = value => page.evaluate(value => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value }); document.dispatchEvent(new Event('visibilitychange')); }, value);
    // A busy computer can take longer than that to start the page. It stops at the first question, so a second one still fails.
    for (let i = 0; i < 20 && !(state.asked && state.account); i++) await pass(.1);
    assert.equal(state.asked, 1); assert.equal(state.account, 1);
    await visible('hidden'); await pass(300); assert.equal(state.asked, 1, 'hidden');
    state.fail = true; await visible('visible'); await pass(1); assert.equal(state.asked, 2);
    for (let i = 0; i < 10; i++) await pass(60);
    assert.ok(state.asked <= 6, `asked ${state.asked - 2} times in ten minutes without a connection`);
    state.fail = false; state.waiting = false; await visible('hidden'); await visible('visible'); await pass(1);
    const before = state.asked; for (let i = 0; i < 5; i++) await pass(60);
    assert.equal(state.asked, before, 'finished'); assert.equal(state.account, 1, 'without an account only once');
    await context.close();
  }
  // The opening plays first. The reply waits until the door is up.
  {
    const { context, page, state, heard, pass, note } = await open([quoteReply(1, 'Paint Studio', 1)], { job: true, opening: '' });
    await page.goto(origin); await pass(3);
    assert.equal(await note.count(), 0); assert.deepEqual(await heard(), ['running:signature']);
    await pass(6); await page.getByRole('button', { name: 'Get started' }).click();
    // A sound that loads for over a second is left out, so the clock takes small steps and then lets the file load.
    for (let i = 0; i < 20 && !await note.count(); i++) await pass(.4);
    await page.waitForTimeout(1000); await pass(.1);
    await note.waitFor(); assert.deepEqual(await heard(), ['running:signature', 'running:reply']); assert.ok(state.asked >= 1);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('replies: ok');
} finally { await browser?.close(); server.kill(); }
