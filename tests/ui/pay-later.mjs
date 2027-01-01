// Paying a bigger job over time with Zip (D-049), on a phone. Mock API and a stand-in for Stripe's form.
// The build needs any NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY for the payment form to open.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 3257, origin = `http://127.0.0.1:${port}`;
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore', env: { ...process.env, PAY_LATER: 'practice', STRIPE_SECRET_KEY: 'sk_test_synthetic0000' } });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch {} if (!ready) await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString(), now = at(0);
  let state = 'quotes_ready', payment = { status: 'not_requested' }, payLater, answer = 'awaiting_payment';
  const snapshot = () => ({
    id, kind: 'guest', state, revision: 3, request: { vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Scratches on two doors', created_at: now },
    details: { name: 'Synthetic Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' },
    quotes: [{ id: quoteId, expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', expert_name: 'Sample Technician', expert_description: 'Synthetic repair specialist.', scope_summary: 'Repaint two doors', total_price_cents: 126500, currency: 'AUD', status: 'issued', expires_at: at(48), starts_at: at(72), ends_at: at(76) }],
    selected_quote_id: state === 'quotes_ready' ? null : quoteId, appointment: state === 'quotes_ready' ? null : { starts_at: at(72), ends_at: at(76) },
    events: [], photos: [], completion_photos: [], completion_review: { state: null }, payment, ...(payLater ? { pay_later: payLater } : {}),
  });
  const headers = { 'X-Skycar-Account': `guest:${id}` };
  await page.route(/\/api\/v1\/care\/journey\/[^/]+$/, route => route.fulfill({ headers, json: { data: snapshot() } }));
  await page.route(/\/checkout\?session=/, route => route.fulfill({ headers, json: { data: { status: answer } } }));
  const journey = `${origin}/care/journey/${id}`, pay = page.getByRole('region', { name: 'Payment', exact: true });
  const shot = async (target, name) => { if (process.env.SKYCAR_SHOTS) await target.screenshot({ path: `${process.env.SKYCAR_SHOTS}/${name}.png`, style: 'nav{display:none!important}' }); };

  // Switched off, nothing mentions Zip.
  state = 'scheduled';
  await page.goto(journey);
  await pay.getByRole('button', { name: 'Pay $1,265.00 securely' }).waitFor();
  assert.equal(await page.getByText(/zip/i).count(), 0);

  // Before booking, the customer learns they can. A smaller job doesn't mention it.
  state = 'quotes_ready';
  for (const [from_cents, shown] of [[130000, 0], [100000, 1]]) {
    payLater = { from_cents, offered: false };
    await page.goto(journey);
    await page.getByRole('button', { name: /^(Book|Choose)/ }).first().click();
    await page.getByRole('button', { name: 'Request this appointment' }).waitFor();
    assert.equal(await page.getByText('over time with Zip if Zip approves you').count(), shown);
  }
  await shot(page.locator('#book'), 'pay-later-book');

  // Next to the Pay button, on every width.
  state = 'scheduled'; payLater = { from_cents: 100000, offered: true };
  await page.goto(journey);
  await pay.getByText('Or pay over time with Zip.').waitFor();
  for (const width of [320, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `fits ${width}`); }
  await shot(pay, 'pay-later-pay');

  // Zip said no, or the customer came back without finishing: they can try again or use a card.
  await page.goto(`${journey}?checkout_session=cs_test_zip`);
  await pay.getByRole('alert').filter({ hasText: 'You can try again, or pay by card.' }).waitFor();
  await pay.getByRole('button', { name: 'Pay $1,265.00 securely' }).waitFor();
  assert.equal(new URL(page.url()).search, '');

  // Paid with Zip, then refunded to Zip.
  payLater = { from_cents: 100000, offered: false, used: true }; payment = { status: 'held', amount_cents: 126500, held_at: now };
  await page.goto(journey);
  await pay.getByText('You paid with Zip. Skycar has the full amount').waitFor();
  await shot(pay, 'pay-later-paid');
  payment = { status: 'refunded', amount_cents: 126500, refunded_at: now }; state = 'cancelled';
  await page.goto(journey);
  await pay.getByText('The refund goes back to your Zip account.').waitFor();

  // The terms and the privacy page match while it is on.
  await page.goto(`${origin}/terms`);
  await page.getByText('Jobs of $1,000 or more can also be paid over time with Zip').waitFor();
  await page.goto(`${origin}/privacy`);
  await page.getByText('you give your details to Zip').waitFor();
  assert.deepEqual(errors, []);
  console.log('pay-later UI passed');
} finally { await browser?.close(); server.kill(); }
