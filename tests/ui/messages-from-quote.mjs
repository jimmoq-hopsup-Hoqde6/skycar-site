// The chat before the customer chooses: one for each quote, and a new time agreed there goes on the quote (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3224', uuid = letter => `${letter.repeat(8)}-${letter.repeat(4)}-4${letter.repeat(3)}-8${letter.repeat(3)}-${letter.repeat(12)}`;
const id = uuid('a'), account = uuid('b'), coast = uuid('c'), other = uuid('d'), guest = `guest:${id}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3224'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(origin)).ok) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const now = Date.parse('2026-12-28T00:00:00Z'), iso = minutes => new Date(now + minutes * 60000).toISOString();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Australia/Adelaide' });
  const tech = await context.newPage(), customer = await context.newPage(), errors = [];
  for (const page of [tech, customer]) { page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); await page.clock.install({ time: now }); }

  const quote = (letter, expert, name, cents) => ({ id: uuid(letter), expert_id: expert, expert_name: name, expert_description: 'Mobile paint repairs.', scope_summary: 'Repair and repaint the left rear door', total_price_cents: cents, currency: 'AUD', status: 'issued', expires_at: iso(2880), starts_at: iso(4320), ends_at: iso(4440) });
  const quotes = [quote('1', coast, 'Coastline Paint Repair', 82225), quote('2', other, 'Hills Mobile Repairs', 90000)];
  const chats = { [coast]: [], [other]: [] }, readTo = { customer: { [coast]: 0, [other]: 0 }, technician: { [coast]: 0 } }, asked = new Set(), sentQuotes = [];
  let heldQuote = null; // what the chat still answers while only the booking page knows about a change
  const chat = (route, role, expert, headers) => {
    const list = chats[expert], request = route.request();
    if (request.method() === 'POST') {
      const command = request.postDataJSON();
      if (command.action === 'read') readTo[role][expert] = command.up_to;
      else list.push({ id: list.length + 1, sender: role, body: command.body, created_at: iso(list.length * 2) });
    }
    return route.fulfill({ headers, json: { data: { enabled: true, open: true, quote_id: heldQuote || quotes.find(item => item.expert_id === expert).id, unread: list.filter(item => item.sender !== role && item.id > readTo[role][expert]).length, messages: list } } });
  };
  const failed = { status: 503, json: { error: { message: 'Not part of this test', retryable: false } } };
  await customer.route(/\/api\/v1\/care\/journey\//, route => {
    const url = new URL(route.request().url()), headers = { 'X-Skycar-Account': guest };
    if (url.pathname.endsWith('/messages')) { asked.add(url.searchParams.get('expert')); return chat(route, 'customer', url.searchParams.get('expert'), headers); }
    if (!url.pathname.endsWith(id)) return route.fulfill(failed);
    return route.fulfill({ headers, json: { data: { id, kind: 'guest', state: 'quotes_ready', revision: 1, request: { vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Scratch on the left rear door', created_at: iso(-300) }, details: { name: 'Sam Example', phone: '0400000000', suburb: 'Norwood', postcode: '5067' }, quotes, selected_quote_id: null, appointment: null, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' } } } });
  });
  await tech.route(/\/api\/v1\/technician\//, route => {
    const path = new URL(route.request().url()).pathname, headers = { 'X-Skycar-Account': account };
    if (path.endsWith('/messages')) return chat(route, 'technician', coast, headers);
    if (!path.endsWith(id)) return route.fulfill(failed);
    if (route.request().method() === 'POST') {
      const { payload } = route.request().postDataJSON(); sentQuotes.push(payload);
      quotes[0] = { ...quotes[0], id: uuid('3'), starts_at: payload.starts_at, ends_at: payload.ends_at };
      return route.fulfill({ headers, json: { data: { id, action: 'quote', state: 'quotes_ready', quote_id: uuid('3'), replayed: false } } });
    }
    const { id: quoteId, scope_summary, total_price_cents, currency, status, expires_at, starts_at, ends_at } = quotes[0];
    return route.fulfill({ headers, json: { data: { profile: { expert_id: coast, business_name: 'Coastline Paint Repair', description: 'Mobile paint repairs.', services: ['repair'], postcodes: ['5067'], insurance_valid_until: '2030-12-31' },
      own_quotes: [{ id: quoteId, scope_summary, technician_price_cents: 65000, total_price_cents, currency, status, expires_at, starts_at, ends_at }],
      job: { id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Scratch on the left rear door', postcode: '5067', state: 'quotes_ready', access: 'invited', created_at: iso(-300), appointment: null, contact: null, photos: [] } } } });
  });
  await mkdir('.garage-qa', { recursive: true });
  const send = async (panel, text) => { await panel.getByLabel('Your message').fill(text); await panel.getByRole('button', { name: 'Send', exact: true }).click(); await panel.getByRole('log').getByText(text).waitFor(); };

  // Each quote has its own chat.
  await customer.goto(`${origin}/care/journey/${id}`);
  const card = customer.getByRole('article', { name: 'Quote from Coastline Paint Repair' }), panel = card.getByRole('region', { name: 'Messages with Coastline Paint Repair' });
  await customer.getByRole('region', { name: 'Messages with Hills Mobile Repairs' }).waitFor();
  await panel.getByRole('button', { name: 'Message Coastline Paint Repair' }).click();
  await send(panel, 'Can you fix the dent too? I’m free Wed 30/12 or Thu 31/12, 9:00 to 11:00.');
  assert.deepEqual([...asked].sort(), [coast, other]); assert.equal(chats[other].length, 0);

  // The technician answers, then puts the agreed time on the quote. The form starts from the quote they sent.
  await tech.bringToFront(); await tech.goto(`${origin}/technician/jobs/${id}#messages`);
  const techPanel = tech.getByRole('region', { name: 'Messages', exact: true });
  await techPanel.getByText('Can you fix the dent too?', { exact: false }).waitFor();
  await send(techPanel, 'Yes, that’s included. Thursday at 9:30 works, I’ll change the quote.');
  await techPanel.screenshot({ path: '.garage-qa/chat-quote-technician.png' });
  await tech.getByRole('heading', { name: 'Change your quote' }).waitFor();
  assert.equal(await tech.getByLabel('Work and inspection scope').inputValue(), quotes[0].scope_summary);
  assert.equal(await tech.getByLabel('Your price before GST (AUD)').inputValue(), '650.00');
  assert.equal(await tech.getByLabel('Proposed appointment start').inputValue(), '2026-12-31T10:30');
  await tech.getByLabel('Quote valid until').fill('2026-12-31T10:00');
  await tech.getByLabel('Proposed appointment start').fill('2026-12-31T09:30');
  await tech.getByRole('button', { name: 'Send changed quote' }).click();
  await tech.getByText('must be before the appointment starts', { exact: false }).waitFor(); assert.equal(sentQuotes.length, 0);
  await tech.getByLabel('Quote valid until').fill('2026-12-30T10:30');
  await tech.getByRole('button', { name: 'Send changed quote' }).click();
  await tech.getByText('Your proposal is saved', { exact: false }).waitFor();
  assert.equal(sentQuotes[0].starts_at, '2026-12-30T23:00:00.000Z'); assert.equal(sentQuotes[0].total_price_cents, 65000);

  // The customer's open chat notices, and the quote shows the new time without losing the conversation.
  await customer.bringToFront(); await customer.clock.runFor(9000);
  await panel.getByText('Coastline Paint Repair changed their quote.', { exact: false }).waitFor();
  await panel.getByRole('log').getByText('I’ll change the quote', { exact: false }).waitFor();
  await card.getByText(/9:30/).first().waitFor();
  await card.screenshot({ path: '.garage-qa/chat-quote-customer.png' });
  // The booking page refreshes by itself too (D-030). When it shows a change before the chat does, the customer is still told.
  await customer.reload();
  await panel.getByRole('button', { name: /^(Open messages|Read \d+ new)/ }).click();
  await panel.getByRole('log').getByText('I’ll change the quote', { exact: false }).waitFor();
  assert.equal(await panel.getByText('changed their quote', { exact: false }).count(), 0);
  heldQuote = quotes[0].id; quotes[0] = { ...quotes[0], id: uuid('4'), total_price_cents: 79900 };
  await customer.clock.runFor(16000);
  await card.getByText('$799', { exact: false }).first().waitFor();
  await panel.getByText('Coastline Paint Repair changed their quote.', { exact: false }).waitFor();
  heldQuote = null;
  for (const page of [tech, customer]) for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no sideways scrolling at ${width}`);
  }
  assert.deepEqual(errors, []);
  console.log('PASS: a chat for each quote → dates get through → technician changes the quote → customer’s page shows the new time (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
