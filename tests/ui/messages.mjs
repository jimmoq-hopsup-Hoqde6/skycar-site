// The chat on both sides of one mocked booking. Real rules run in PostgreSQL and in the unit tests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3223', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', guest = `guest:${id}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3223'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(origin)).ok) { ready = true; break; } } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const now = Date.parse('2026-12-28T22:10:00Z'), iso = minutes => new Date(now + minutes * 60000).toISOString();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const tech = await context.newPage(), customer = await context.newPage(), errors = [];
  for (const page of [tech, customer]) { page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message)); await page.clock.install({ time: now }); }

  const messages = [], readTo = { customer: 0, technician: 0 }, commands = [];
  let enabled = true, open = true, dropReply = false;
  const appointment = { starts_at: iso(3000), ends_at: iso(3120) };
  const view = role => enabled ? { enabled, open, unread: messages.filter(item => item.sender !== role && item.id > readTo[role]).length, messages: messages.map(item => ({ id: item.id, sender: item.sender, body: item.body, created_at: item.created_at })) } : { enabled, open: false, unread: 0, messages: [] };
  const chat = (route, role, headers) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const command = request.postDataJSON(); commands.push({ role, ...command });
      if (command.action === 'read') readTo[role] = Math.max(readTo[role], command.up_to);
      else if (!messages.some(item => item.key === command.id)) messages.push({ id: messages.length + 1, key: command.id, sender: role, body: command.body, created_at: iso(messages.length * 3) });
      if (dropReply) { dropReply = false; return route.abort('failed'); }
    }
    return route.fulfill({ json: { data: view(role) }, headers });
  };
  const profile = { expert_id: account, business_name: 'Coastline Paint Repair', description: 'Mobile scratch and dent repairs.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const job = { id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Scratch on the left rear door', postcode: '5067', state: 'scheduled', access: 'selected', created_at: iso(-3000), appointment, contact: null };
  await tech.route(/\/api\/v1\/technician\//, route => {
    const path = new URL(route.request().url()).pathname, headers = { 'X-Skycar-Account': account };
    if (path.endsWith('/messages')) return chat(route, 'technician', headers);
    if (path.endsWith('/jobs')) return route.fulfill({ json: { data: { profile, has_more: false, jobs: [job], new_messages: view('technician').unread ? [id] : [] } }, headers });
    if (path.endsWith(id)) return route.fulfill({ json: { data: { profile, own_quotes: [], completion_photos: [], job: { ...job, photos: [], contact: { name: 'Sam Example', address: '14 Example Street', suburb: 'Norwood', postcode: '5067' } } } }, headers });
    return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test', retryable: false } } });
  });
  await customer.route(/\/api\/v1\/care\/journey\//, route => {
    const headers = { 'X-Skycar-Account': guest };
    if (route.request().url().endsWith('/messages')) return chat(route, 'customer', headers);
    if (!route.request().url().endsWith(id)) return route.fulfill({ status: 503, json: { error: { message: 'Not part of this test', retryable: false } } });
    return route.fulfill({ headers, json: { data: { id, kind: 'guest', state: 'scheduled', revision: 1, request: { vehicle: job.vehicle, service: 'repair', description: job.description, created_at: job.created_at }, details: { name: 'Sam Example', phone: '0400000000', suburb: 'Norwood', postcode: '5067', address: '14 Example Street' },
      quotes: [{ id: quoteId, expert_name: profile.business_name, expert_description: profile.description, scope_summary: 'Repair and repaint the left rear door', total_price_cents: 82225, currency: 'AUD', status: 'selected', expires_at: iso(-600), ...appointment }],
      selected_quote_id: quoteId, appointment, events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'held', amount_cents: 82225, held_at: iso(-1000) } } } });
  });
  await mkdir('.garage-qa', { recursive: true });
  const shoot = async (page, name) => { await panel(page).scrollIntoViewIfNeeded(); await panel(page).screenshot({ path: `.garage-qa/${name}.png` }); };
  const panel = page => page.getByRole('region', { name: 'Messages', exact: true });
  const write = async (page, text) => { await panel(page).getByLabel('Your message').fill(text); await panel(page).getByRole('button', { name: 'Send' }).click(); };

  await customer.goto(`${origin}/care/journey/${id}`);
  await panel(customer).getByRole('button', { name: 'Message Coastline Paint Repair' }).click();

  // A phone number is stopped on the page, and the text stays to be corrected.
  await write(customer, 'Call me on 0400 000 000');
  await panel(customer).getByRole('alert').getByText('personal details', { exact: false }).waitFor();
  assert.equal(commands.length, 0);
  await shoot(customer, 'chat-personal-details-blocked');

  // A lost answer is tried again with the same id, so the message is saved once.
  dropReply = true;
  await write(customer, 'Hi, can you use my driveway? The gate will be open.');
  await panel(customer).getByText('It won’t be sent twice.', { exact: false }).waitFor();
  await panel(customer).getByRole('button', { name: 'Send' }).click();
  await panel(customer).getByRole('log').getByText('can you use my driveway', { exact: false }).waitFor();
  assert.equal(messages.length, 1); assert.equal(commands[0].id, commands[1].id);
  assert.equal(await panel(customer).getByLabel('Your message').inputValue(), '');

  // The technician sees it in the job list, and it counts as read only once opened.
  await tech.bringToFront(); await tech.goto(`${origin}/technician/jobs`);
  await tech.getByText('New message', { exact: true }).waitFor();
  await tech.goto(`${origin}/technician/jobs/${id}`);
  await panel(tech).getByText('You have 1 new message.').waitFor();
  assert.equal(readTo.technician, 0);
  assert.equal(await tech.locator('a[href^="tel:"]').count(), 0);
  await tech.getByRole('link', { name: 'Send them a message' }).waitFor();
  await panel(tech).getByRole('button', { name: 'Read 1 new message' }).click();
  await panel(tech).getByText('can you use my driveway', { exact: false }).waitFor();
  await assertSoon(() => readTo.technician === 1);
  await write(tech, 'The driveway is perfect. I’ll need a power point within 20 metres.');
  await panel(tech).getByRole('log').getByText('The driveway is perfect', { exact: false }).waitFor();

  // The customer's open chat finds out by itself.
  await customer.bringToFront(); await customer.clock.runFor(9000);
  await panel(customer).getByRole('log').getByText('The driveway is perfect', { exact: false }).waitFor();
  await write(customer, 'There’s one in the garage. See you then!');
  await panel(customer).getByRole('log').getByText('one in the garage', { exact: false }).waitFor();
  await shoot(customer, 'chat-customer');
  await tech.bringToFront(); await tech.clock.runFor(9000);
  await panel(tech).getByRole('log').getByText('one in the garage', { exact: false }).waitFor();
  await shoot(tech, 'chat-technician');

  for (const page of [tech, customer]) for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no sideways scrolling at ${width}`);
  }

  // The link in the email opens the chat. Once it is closed it can only be read, and switched off it is gone.
  open = false;
  await customer.goto('about:blank'); await customer.goto(`${origin}/care/journey/${id}#messages`);
  await panel(customer).getByText('This chat is closed.', { exact: false }).waitFor();
  assert.equal(await panel(customer).getByLabel('Your message').count(), 0);
  enabled = false;
  await customer.reload(); await customer.getByRole('heading', { name: 'Your appointment is confirmed' }).waitFor();
  assert.equal(await panel(customer).count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: phone number blocked → lost reply sent once → new message label → read when opened → live answers → email link → closed → switched off (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }

async function assertSoon(check) {
  for (let i = 0; i < 50; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.fail(`never true: ${check}`);
}
