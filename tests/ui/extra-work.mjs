// Extra work on site and the "protected when you pay upfront" message (D-018). Mock API and a stand-in for Stripe's form.
// The build needs any NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY for the payment form to open.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const port = 3221, origin = `http://127.0.0.1:${port}`;
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const customer = `guest:${id}`, staff = 'operations-admin';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(port)], { stdio: 'ignore' });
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
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const now = at(0);

  let state = 'scheduled', payment = { status: 'not_requested' }, items = [], enabled = true, loseReply = false;
  const sent = [], checked = [];
  const held = { status: 'held', amount_cents: 63250, held_at: now };
  const forRole = role => items.map(({ technician_price_cents, ...item }) => role !== 'customer' ? { ...item, technician_price_cents, ...(role === 'staff' ? { payout_status: 'pending' } : {}) } : item);
  const act = body => {
    const item = items.find(entry => entry.id === body.id);
    if (body.action === 'send' && !item) items.push({ id: body.id, description: body.description, technician_price_cents: body.price_cents, total_price_cents: Math.round(body.price_cents * 1.265), status: 'sent', payment_status: 'none', created_at: now, paid_at: null });
    if (body.action === 'refund') item.payment_status = 'refunded';
    if (body.action === 'withdraw') item.status = 'withdrawn';
    if (body.action === 'decline') item.status = 'declined';
    return body.action === 'pay' ? { status: 'awaiting_payment', client_secret: 'cs_test_synthetic' } : { status: 'saved' };
  };
  const extraWork = (role, account) => async route => {
    const request = route.request(), headers = { 'X-Skycar-Account': account };
    if (request.method() === 'GET') return route.fulfill({ headers, json: { data: { enabled, items: forRole(role) } } });
    const body = request.postDataJSON(); sent.push(body);
    const data = act(body);
    if (loseReply) { loseReply = false; return route.abort('failed'); }
    return route.fulfill({ headers, json: { data } });
  };
  const snapshot = () => ({
    id, kind: 'guest', state, revision: 3, request: { vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Dent in the front guard', created_at: now },
    details: { name: 'Synthetic Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000', address: '1 Test Street' },
    quotes: [{ id: quoteId, expert_id: expert, expert_name: 'Sample Technician', expert_description: 'Synthetic repair specialist.', scope_summary: 'Repair and repaint the front guard', total_price_cents: 63250, currency: 'AUD', status: 'issued', expires_at: at(48), starts_at: at(-1), ends_at: at(2) }],
    selected_quote_id: state === 'quotes_ready' ? null : quoteId, appointment: state === 'quotes_ready' ? null : { starts_at: at(-1), ends_at: at(2) }, events: [], photos: [], completion_photos: [], completion_review: { state: state === 'completed' ? 'confirmed' : null }, payment,
  });
  await page.route(/\/api\/v1\/care\/journey\/[^/]+$/, route => route.fulfill({ headers: { 'X-Skycar-Account': customer }, json: { data: snapshot() } }));
  let viewer = 'customer';
  await page.route(/\/api\/v1\/care\/journey\/[^/]+\/extra-work$/, route => extraWork(viewer, viewer === 'staff' ? staff : customer)(route));
  await page.route('**/api/v1/operations/care**', route => route.fulfill({ headers: { 'X-Skycar-Account': staff }, json: { data: new URL(route.request().url()).searchParams.has('id')
    ? { ...snapshot(), payout: { status: 'transferred', amount_cents: 50000, gst_cents: 0, attempts: 1, transferred_at: now } }
    : { queue: [{ id, kind: 'guest', service: 'repair', description: 'Dent in the front guard', created_at: now, state }], experts: [], integrations: { assessment: 'Manual', payments: 'Test', notifications: 'In-app' } } } }));
  await page.route(/\/api\/v1\/technician\/jobs\/[^/]+\/extra-work$/, extraWork('technician', expert));
  await page.route(/\/checkout\?session=/, route => {
    checked.push(new URL(route.request().url()).searchParams.get('session'));
    Object.assign(items.find(item => item.status === 'sent'), { status: 'approved', payment_status: 'held', paid_at: now });
    return route.fulfill({ headers: { 'X-Skycar-Account': customer }, json: { data: { status: 'held' } } });
  });
  await page.route(/\/api\/v1\/technician\/jobs(?:\/[^/]+)?$/, route => route.fulfill({ headers: { 'X-Skycar-Account': expert }, json: { data: {
    profile: { expert_id: expert, business_name: 'Sample Technician', description: 'Synthetic repair specialist.', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' },
    job: { id, kind: 'guest', vehicle: 'Toyota Corolla 2020', service: 'repair', description: 'Dent in the front guard', postcode: '5000', state, access: 'selected', created_at: at(-24), appointment: { starts_at: at(-1), ends_at: at(2) }, contact: null, photos: [] },
    own_quotes: [], completion_photos: [], estimate: null,
  } } }));
  await page.addInitScript(() => { window.Stripe = () => ({ initEmbeddedCheckout: async ({ fetchClientSecret }) => { const secret = await fetchClientSecret(); let form; return { mount: target => { form = document.createElement('p'); form.textContent = `Card form ${secret}`; target.append(form); }, destroy: () => form?.remove() }; } }); });

  const shot = async (target, name) => { if (process.env.SKYCAR_SHOTS) await target.screenshot({ path: `${process.env.SKYCAR_SHOTS}/${name}.png`, style: 'nav{display:none!important}' }); };
  const fits = async () => {
    for (const width of [320, 390, 1440]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `fits ${width}`); }
    await page.setViewportSize({ width: 390, height: 844 });
  };
  const journey = `${origin}/care/journey/${id}`, job = `${origin}/technician/jobs/${id}`;
  const extra = page.getByRole('region', { name: 'Extra work' }), pay = page.getByRole('region', { name: 'Payment', exact: true });

  // Before paying, the customer reads what protects them.
  await page.goto(journey);
  await pay.getByRole('heading', { name: 'How your money is protected' }).waitFor(); await pay.getByText('Your money is safe.').waitFor();
  for (const promise of ['No extra costs.', 'Nothing is added without your OK.', 'Skycar holds your payment.', 'If something isn’t right, tell us before you sign off.']) await pay.getByText(promise).waitFor();
  assert.equal(await pay.getByText(/warranty/i).count(), 0, 'the hidden warranty is never promised');
  assert.equal(await extra.count(), 0, 'nothing about extra work until there is some');
  await fits(); await shot(pay, 'payment-protection');

  // The technician sends extra work. A lost answer and a second tap still ask the customer once.
  state = 'in_progress'; payment = held;
  await page.goto(job);
  await extra.getByRole('button', { name: 'Additional work' }).click();
  await extra.getByLabel('What needs doing, and why').fill('The dent goes into the front door, so the door needs repair and paint too.');
  await extra.getByLabel(/Your price for this work/).fill('200');
  await extra.getByText('$253.00').waitFor();
  await fits(); await shot(extra, 'technician-additional-work');
  loseReply = true;
  await extra.getByRole('button', { name: 'Send to customer' }).click();
  await extra.getByText('Waiting for the customer. Don’t start this work yet.').waitFor();
  assert.equal(await extra.getByRole('alert').count(), 0, 'no error once it is saved');
  assert.equal(items.length, 1); assert.equal(sent[0].price_cents, 20000);
  assert.equal(await extra.getByRole('button', { name: 'Additional work' }).count(), 0, 'one request at a time');
  await fits(); await shot(extra, 'technician-waiting');

  // The customer says no: the job stays as booked.
  await page.goto(journey);
  await extra.getByRole('heading', { name: 'Your technician found extra work' }).waitFor();
  assert.equal(await extra.getByText('$200.00').count(), 0, 'the customer sees only their own price');
  await fits(); await shot(extra, 'customer-approve-or-decline');
  await extra.getByRole('button', { name: 'No, just do the original job' }).click();
  await extra.getByText('You said no. Only the work in your quote goes ahead, at the same price.').waitFor();
  await pay.getByText('You’ve paid $632.50').waitFor();
  await page.goto(job);
  await extra.getByText('The customer said no. Do the original job at the original price.').waitFor();
  assert.equal(await extra.getByRole('button', { name: 'Additional work' }).count(), 1);

  // The customer approves by paying, and only the server's answer marks it paid.
  items = [{ ...items[0], status: 'sent' }];
  await page.goto(journey);
  await extra.getByRole('button', { name: 'Approve and pay $253.00' }).click();
  await extra.getByText('Card form cs_test_synthetic').waitFor();
  assert.deepEqual(sent.at(-1), { action: 'pay', id: items[0].id }, 'the browser never sends a price');
  assert.equal(await extra.getByText(/You approved this/).count(), 0);
  await page.goto(`${journey}?extra_session=cs_test_paid`);
  await extra.getByText(/You approved this and paid \$253\.00/).waitFor();
  assert.deepEqual(checked, ['cs_test_paid']); assert.equal(new URL(page.url()).search, '');
  await fits(); await shot(extra, 'customer-approved');
  await page.goto(job);
  await extra.getByText('Approved and paid. You can do this work.').waitFor();
  await shot(extra, 'technician-approved');

  // Staff can retry the technician's payout for it, or refund only this work with a reason.
  viewer = 'staff'; state = 'completed';
  await page.goto(`${origin}/operations/care`);
  await page.getByRole('button', { name: /Repair · Your service is complete/ }).click();
  await extra.getByRole('button', { name: 'Retry this payout' }).click();
  await extra.getByText('Refund only this extra work').click();
  await extra.getByLabel('Reason (saved with the refund)').fill('The extra work was not done.');
  await extra.getByLabel(/can’t be undone/).check(); await fits(); await shot(extra, 'staff-extra-work');
  await extra.getByRole('button', { name: 'Refund extra work' }).click();
  await extra.getByText(/Approved · refunded/).waitFor();
  assert.deepEqual(sent.slice(-2), [{ action: 'release_payout', id: items[0].id }, { action: 'refund', id: items[0].id, reason: 'The extra work was not done.' }]);
  viewer = 'customer'; state = 'in_progress';

  // A technician who takes it back closes the customer's open payment form.
  items = [{ ...items[0], status: 'sent', payment_status: 'none', paid_at: null }];
  await page.goto(journey);
  await extra.getByRole('button', { name: 'Approve and pay $253.00' }).click();
  await extra.getByText('Card form cs_test_synthetic').waitFor();
  items[0].status = 'withdrawn';
  await page.getByText('Card form cs_test_synthetic').waitFor({ state: 'detached', timeout: 15000 });

  // Switched off, a technician has no button.
  enabled = false; items = [];
  await page.goto(job); await page.getByRole('heading', { name: 'After photos' }).waitFor(); await page.waitForTimeout(500);
  assert.equal(await extra.count(), 0);

  // The same promises are one tap away when choosing a quote.
  state = 'quotes_ready'; payment = { status: 'not_requested' };
  await page.goto(journey);
  await page.getByRole('button', { name: /^Book / }).first().click();
  await page.getByText('See how your money is protected').click();
  await page.getByText('No extra costs.').waitFor(); await fits();

  // The same promises can be read before booking, from the first page.
  await page.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  await page.goto(new URL('/', journey).href); await page.getByRole('link', { name: 'How your money is protected' }).click(); await page.waitForURL('**/protection');
  await page.getByRole('heading', { name: 'How your money is protected', level: 1 }).waitFor(); await page.getByText('Skycar holds your payment.').waitFor(); await fits();
  if (process.env.EVIDENCE_DIR) await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/protection.png`, fullPage: true });

  assert.deepEqual(errors, []);
  console.log('PASS: upfront payment promises, extra work sent once, declined, approved by paying, refunded by staff, withdrawn and switched off, phone to desktop widths (mock API).');
} finally { await browser?.close(); server.kill('SIGTERM'); }
