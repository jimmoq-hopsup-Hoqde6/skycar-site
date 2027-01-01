// Someone else is paying (docs/PAYER_LINKS.md): the customer sends a link, the other person pays, the customer is told. Mock API and a stand-in for Stripe's form.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 3266, origin = `http://127.0.0.1:${port}`, shots = process.env.SKYCAR_SHOTS;
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', account = `guest:${id}`, token = 'ab'.repeat(32);
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString(), now = at(0), starts = at(100), ends = at(103), until = at(48);
  const errors = [], sent = [];
  let payer = null, paid = false, offered = true, loseReply = false, refuse = null, linkStatus = null;
  const snapshot = () => ({
    id, kind: 'guest', state: 'scheduled', revision: 3, request: { vehicle: 'Mazda 3 2021', service: 'repair', description: 'Another driver hit the front door', created_at: now },
    details: { name: 'Anna Example', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' },
    quotes: [{ id: quoteId, expert_name: 'Paint Studio', expert_description: 'Repairer', scope_summary: 'Repair and repaint the front door', total_price_cents: 65000, currency: 'AUD', status: 'selected', expires_at: until, starts_at: starts, ends_at: ends }],
    selected_quote_id: quoteId, appointment: { starts_at: starts, ends_at: ends }, events: [], photos: [], completion_photos: [], completion_review: { state: null },
    payment: paid ? { status: 'held', amount_cents: 65000, held_at: now } : { status: 'not_requested' }, ...(offered ? { payer_links: true } : {}), ...(payer ? { payer } : {}),
  });
  const view = () => {
    const about = { customer: 'Anna', service: 'repair', vehicle: 'Mazda 3 2021' };
    if (linkStatus) return { status: linkStatus, ...about, amount_cents: 65000 };
    if (paid) return { status: 'paid', ...about, amount_cents: 65000 };
    if (!payer) return { status: 'closed', ...about };
    payer.opened = true;
    return { status: 'ready', ...about, amount_cents: 65000, work: 'Repair and repaint the front door', technician: 'Paint Studio', starts_at: starts, ends_at: ends, expires_at: until };
  };
  const phone = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] });
    await context.route('https://js.stripe.com/**', route => route.fulfill({ contentType: 'text/javascript', body: `window.Stripe=()=>({initEmbeddedCheckout:async o=>{const s=await o.fetchClientSecret();return{mount:e=>{e.innerHTML='<p style="color:#111;padding:20px">Card form '+s+'</p>'},destroy(){}}}})` }));
    await context.route(/\/api\/v1\/care\/journey\/[^/]+$/, route => route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: snapshot() } }));
    await context.route(/\/api\/v1\/care\/journey\/[^/]+\/payer$/, route => {
      const request = route.request(); sent.push([request.method(), request.postDataJSON()]);
      if (refuse) return route.fulfill({ status: 409, json: { error: { code: 'PAYER_TOO_LATE', message: refuse, retryable: false } } });
      payer = request.method() === 'DELETE' ? null : { name: request.postDataJSON().name, token, expires_at: until, opened: false, status: 'waiting' };
      return route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { saved: true } } });
    });
    await context.route('**/api/v1/pay', route => {
      if (loseReply) { loseReply = false; return route.abort('failed'); }
      if (route.request().postDataJSON().token !== token) return route.fulfill({ status: 404, json: { error: { code: 'PAYER_LINK_UNKNOWN', message: 'This payment link isn’t complete. Open the whole link from the message you got.', retryable: false } } });
      return route.fulfill({ json: { data: view() } });
    });
    await context.route('**/api/v1/pay/checkout**', route => {
      if (route.request().method() === 'POST') return payer ? route.fulfill({ json: { data: { status: 'awaiting_payment', client_secret: 'secret' } } }) : route.fulfill({ status: 409, json: { error: { code: 'PAYER_LINK_CLOSED', message: 'This payment link no longer works. Nothing has been charged. Ask the person who sent it for a new one.', retryable: false } } });
      if (loseReply) { loseReply = false; return route.abort('failed'); }
      if (new URL(route.request().url()).searchParams.get('session') === 'cs_test_no') return route.fulfill({ json: { data: { status: 'not_paid', token } } });
      paid = true; payer = { ...payer, status: 'paid' };
      return route.fulfill({ json: { data: { status: 'paid', token } } });
    });
    const page = await context.newPage(); page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
    return page;
  };
  const fits = async page => { for (const width of [320, 1440, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `fits ${width}`); } };
  const shot = async (target, name) => { if (shots) await target.screenshot({ path: `${shots}/${name}.png` }); };
  const book = `${origin}/care/journey/${id}`, pay = `${origin}/pay#${token}`;

  // The customer asks the other driver to pay.
  const anna = await phone(); await anna.goto(book);
  const panel = anna.getByRole('region', { name: 'Payment', exact: true });
  await panel.getByRole('button', { name: 'Pay $650.00 securely' }).waitFor();
  await panel.getByText('Is someone else paying?').click();
  await panel.getByLabel('Who is paying?').fill('the other driver');
  await fits(anna); await shot(panel, '1-customer-asks');
  refuse = 'Your appointment is too soon to wait for someone else. Please pay it yourself, and ask them to pay you back.';
  await panel.getByRole('button', { name: 'Make their payment link' }).click(); await panel.getByText(refuse).waitFor(); refuse = null;
  await panel.getByRole('button', { name: 'Make their payment link' }).click();
  await panel.getByRole('heading', { name: 'The other driver can pay $650.00' }).waitFor();
  await anna.getByRole('heading', { name: 'Waiting for the other driver to pay' }).waitFor();
  assert.deepEqual(sent.at(-1), ['POST', { name: 'the other driver' }]);
  assert.equal(await panel.getByRole('button', { name: /^Pay \$/ }).count(), 0, 'no second Pay button');
  await panel.getByRole('button', { name: 'Copy the link' }).click(); await panel.getByText(/Link copied/).waitFor();
  assert.equal(await anna.evaluate(() => navigator.clipboard.readText()), pay);
  await fits(anna); await shot(panel, '2-customer-waits');

  // The other driver opens it on a weak signal. Nothing private is there, and the address never carries the token to a server.
  const driver = await phone(); loseReply = true; await driver.goto(pay);
  await driver.getByRole('heading', { name: 'Anna asked you to pay for a repair' }).waitFor();
  const words = await driver.locator('main').innerText();
  for (const text of ['$650.00', 'Mazda 3 2021', 'Repair and repaint the front door', 'Paint Studio', 'GST included', 'The technician is paid only after the job is finished']) assert.ok(words.includes(text), text);
  assert.doesNotMatch(words, /0400|Test Street|Example|Another driver hit/);
  await fits(driver); if (shots) await driver.screenshot({ path: `${shots}/3-payer.png`, fullPage: true });
  await driver.getByRole('button', { name: 'Pay $650.00 securely' }).click(); await driver.getByText('Card form secret').waitFor();
  assert.equal(await driver.getByRole('button', { name: /^Pay \$/ }).count(), 0);

  // Back without paying, then paid. A lost answer is asked again, and the link stays in the address.
  await driver.goto(`${origin}/pay?checkout_session=cs_test_no`);
  await driver.getByText('Your payment wasn’t completed and nothing was charged. You can try again below.').waitFor();
  assert.equal(driver.url(), pay); await driver.getByRole('button', { name: 'Pay $650.00 securely' }).waitFor();
  loseReply = true; await driver.goto(`${origin}/pay?checkout_session=cs_test_yes`);
  await driver.getByText(/Please don’t pay again/).waitFor();
  await driver.getByRole('heading', { name: 'Thank you. It’s paid.' }).waitFor();
  await fits(driver); await shot(driver, '4-payer-paid');
  await driver.reload(); await driver.getByRole('heading', { name: 'Thank you. It’s paid.' }).waitFor();

  // The customer's open page says so by itself.
  await panel.getByRole('heading', { name: 'The other driver has paid $650.00' }).waitFor({ timeout: 20000 });
  await panel.getByText(/Your booking is paid and secured/).waitFor();
  await anna.getByRole('heading', { name: 'Your appointment is confirmed' }).waitFor();
  await fits(anna); await shot(panel, '5-customer-told');

  // Refunded: both know where the money goes.
  linkStatus = 'refunded'; await driver.reload(); await driver.getByRole('heading', { name: 'You’ve been refunded' }).waitFor(); linkStatus = null;

  // The customer pays after all, and a page the other person still has open says the link is over.
  paid = false; payer = { name: 'Dad', token, expires_at: until, opened: false, status: 'waiting' };
  await driver.reload(); await driver.getByRole('button', { name: /^Pay \$/ }).waitFor();
  await anna.reload(); await panel.getByText('Dad has opened your link.').waitFor();
  await panel.getByRole('button', { name: 'I’ll pay it myself instead' }).click();
  await panel.getByRole('button', { name: 'Pay $650.00 securely' }).waitFor(); assert.equal(sent.at(-1)[0], 'DELETE');
  await driver.getByRole('button', { name: /^Pay \$/ }).click(); await driver.getByRole('heading', { name: 'There’s nothing to pay here' }).waitFor();

  // Ran out: say so, and offer both ways on.
  payer = { name: 'Dad', token, expires_at: at(-1), opened: true, status: 'expired' };
  await anna.reload(); await panel.getByText(/Dad didn’t pay in time/).waitFor();
  await panel.getByRole('button', { name: 'Pay $650.00 securely' }).waitFor(); assert.equal(await panel.getByLabel('Who is paying?').inputValue(), 'Dad');
  await fits(anna); await shot(panel, '6-customer-ran-out');
  linkStatus = 'expired'; await driver.reload(); await driver.getByRole('heading', { name: 'This link has run out' }).waitFor(); linkStatus = null;

  // Switched off: nothing about it on the booking. A broken link explains itself.
  offered = false; payer = null; await anna.reload(); await panel.getByRole('button', { name: 'Pay $650.00 securely' }).waitFor();
  assert.equal(await panel.getByText('Is someone else paying?').count(), 0);
  await driver.goto('about:blank'); await driver.goto(`${origin}/pay#123`); await driver.getByText(/This payment link isn’t complete/).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: someone else pays through a private link, at 320, 390 and 1440px.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
