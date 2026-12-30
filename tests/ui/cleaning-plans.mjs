// Regular cleaning plans (D-042): the invitation, the plans page, how often, and the plan on the booking page. Mocked API only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { careJobPrice } from '../../src/domain/care/pricing.mjs';
import { date } from '../../src/domain/care/when.mjs';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3252', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', nextId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', account = `guest:${id}`;
const usual = '11111111-1111-4111-8111-111111111111', other = '21111111-1111-4111-8111-111111111111', DAY = 86400000;
const start = (port, plans) => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', port], { stdio: 'ignore', env: { ...process.env, SKYCAR_ENV: 'demo', VEHICLE_LOOKUP: 'practice', FEATURE_CARE: 'true', FEATURE_CLEANING_PRICES: 'true', FEATURE_CLEANING_PLANS: plans } });
const servers = [start('3252', 'true'), start('3258', 'false')], off = 'http://127.0.0.1:3258';
let browser;
try {
  for (const url of [origin, off]) {
    let ready = false;
    for (let i = 0; i < 150 && !ready; i++) {
      try { ready = (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok; } catch { /* starting */ }
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'test server must start');
  }
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  const visitor = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    context.setDefaultTimeout(10000);
    await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
    const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
    const coverage = coverageRoute(); await page.route(coverage.pattern, coverage.handler);
    return page;
  };
  const look = async (page, name, target) => {
    for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits ${width}`); }
    if (process.env.EVIDENCE_DIR) { await page.waitForTimeout(250); await (target ?? page).screenshot({ path: `${process.env.EVIDENCE_DIR}/${name}.png`, ...(target ? {} : { fullPage: true, style: 'nav{display:none!important}' }) }); }
  };

  // ---- Switched off: nothing is offered ----
  const closed = await visitor();
  await closed.goto(off); await closed.getByRole('heading', { level: 1 }).first().waitFor();
  await closed.waitForLoadState('networkidle');
  assert.equal(await closed.locator('.clean-advert').count(), 0);
  await closed.goto(`${off}/care/plans`);
  assert.equal(new URL(closed.url()).pathname, '/care/scan');
  await closed.context().close();

  // ---- The invitation on the first page: closing it lasts ----
  const page = await visitor();
  await page.goto(origin);
  const advert = page.getByRole('complementary', { name: 'Always a clean car' });
  await advert.scrollIntoViewIfNeeded();
  await look(page, 'plans-advert', advert);
  if (process.env.EVIDENCE_DIR) { await advert.evaluate(node => node.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.EVIDENCE_DIR}/plans-first-page.png` }); }
  const shy = await visitor();
  await shy.goto(origin); await shy.getByRole('button', { name: 'Hide this for a month' }).click();
  assert.equal(await shy.locator('.clean-advert').count(), 0);
  await shy.reload(); await shy.waitForLoadState('networkidle');
  assert.equal(await shy.locator('.clean-advert').count(), 0, 'stays closed');
  await shy.context().close();

  // ---- The plans page ----
  await advert.getByRole('link', { name: 'See cleaning plans' }).click();
  await page.getByRole('heading', { name: 'Always a clean car.' }).waitFor();
  const basic = page.getByRole('region', { name: 'Basic interior', exact: true });
  await basic.getByText('Not included').waitFor();
  assert.equal(await page.getByRole('radio', { name: 'Just once' }).count(), 0);
  assert.equal(await page.getByRole('radio', { name: 'Every 4 weeks' }).isChecked(), true);
  await look(page, 'plans-page');
  assert.match(await page.getByRole('region', { name: 'Selling your car?' }).getByRole('link', { name: 'See my price' }).getAttribute('href'), /for=detailing&package=pre_sale/);
  await page.getByRole('radio', { name: 'Every 2 weeks' }).check();
  const go = basic.getByRole('link', { name: 'See my price: Basic interior' });
  assert.equal(await go.getAttribute('href'), '/care/scan?for=cleaning&package=basic_interior&every=2');

  // ---- Prices, with the package and rhythm carried along ----
  const total = cents => careJobPrice(cents).total_cents, at = hours => new Date(Math.ceil(Date.now() / 1800000) * 1800000 + hours * 3600000).toISOString();
  const offer = (expert, name, pack, price, minutes) => ({ expert_id: expert, name, package: pack, total_cents: total(price), minutes, next_start: at(5), rating_average: 4.9, rating_count: 12 });
  await page.route('**/api/v1/care/cleaning-prices?*', route => route.fulfill({ json: { data: { offers: [offer(usual, 'Synthetic Cleaner 1', 'basic_interior', 7115, 60), offer(other, 'Synthetic Cleaner 2', 'basic_interior', 7800, 60), offer(usual, 'Synthetic Cleaner 1', 'inside_out', 10000, 90), offer(usual, 'Synthetic Cleaner 1', 'pre_sale', 38000, 420)] } } }));
  await page.goto(`${origin}/care/cleaning?for=cleaning&package=basic_interior&every=2`);
  await page.getByLabel('Suburb').fill('Adelaide'); await page.getByLabel('Postcode').fill('5000');
  await page.getByRole('button', { name: 'See prices' }).click();
  await page.getByRole('heading', { name: 'Choose your clean' }).waitFor();
  assert.equal(await page.getByRole('radio', { name: 'Every 2 weeks' }).isChecked(), true);
  assert.equal(await page.locator('.menu-package h3').first().innerText(), 'Basic interior');
  await page.getByRole('region', { name: 'Basic interior', exact: true }).getByText('each clean').waitFor();
  await look(page, 'plans-menu');
  // A big detail is never repeated, whatever was picked above.
  await page.getByRole('button', { name: 'Choose Pre-sale detail', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Choose Basic interior, every 2 weeks' }).click();
  let sent;
  await page.route('**/api/v1/care/guest-requests', route => { sent = route.request().postDataJSON(); return route.fulfill({ status: 201, json: { data: { id, stage: 'request_received', created_at: new Date().toISOString() } } }); });
  await page.getByText(/Your choice: Basic interior, medium car/).waitFor();
  await page.getByLabel('Your car').fill('Synthetic Mazda CX-5');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Name').fill('Synthetic Customer'); await page.getByLabel('Email').fill('synthetic@example.com'); await page.getByLabel('Phone').fill('0400000000');
  await page.getByRole('checkbox').last().check();
  await page.getByRole('button', { name: 'See my times' }).click();
  await page.getByRole('heading', { name: 'Now choose your time.' }).waitFor();
  assert.deepEqual(sent.cleaning, { package: 'basic_interior', size: 'medium', every_weeks: 2 });

  // ---- The booking page ----
  const headers = { 'X-Skycar-Account': account }, soon = days => new Date(Math.ceil(Date.now() / DAY) * DAY + days * DAY - 1800000).toISOString();
  const quote = (n, expert, starts) => ({ id: `${n}0000000-0000-4000-8000-000000000000`, expert_id: expert, expert_name: `Synthetic Cleaner ${n}`, expert_description: 'Synthetic', from_price_list: true, scope_summary: 'Basic interior, medium car.', total_price_cents: total(n === 1 ? 7115 : 7800), currency: 'AUD', status: 'issued', expires_at: at(4), starts_at: starts, ends_at: new Date(Date.parse(starts) + 3600000).toISOString() });
  const booking = extra => ({ revision: 1, kind: 'guest', request: { vehicle: 'Synthetic Mazda CX-5', service: 'cleaning', description: 'Basic interior.', created_at: at(-1) }, details: { name: 'Synthetic Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' },
    selected_quote_id: null, appointment: null, events: [], photos: [], arrival_photos: [], completion_photos: [], completion_review: { state: null }, payment: { status: 'not_requested' }, quotes: [], ...extra });
  const first = quote(1, usual, soon(2)), choice = { package: 'basic_interior', size: 'medium', every_weeks: null };
  const live = { plan: null, actions: [], lose: '' };
  const pages = {
    [id]: () => booking({ state: 'scheduled', selected_quote_id: first.id, quotes: [{ ...first, status: 'selected' }], appointment: { starts_at: first.starts_at, ends_at: first.ends_at }, payment: { status: 'held', amount_cents: first.total_price_cents, held_at: at(-1) }, cleaning: { plans: true, plan: live.plan, choice, booked: true, held_until: null } }),
    [nextId]: () => booking({ state: 'quotes_ready', quotes: [quote(2, other, at(6)), quote(1, usual, at(8))], cleaning: { plans: true, plan: { ...live.plan, latest: false, next_visit: nextId }, choice, booked: false, held_until: null } }),
  };
  await page.route(/\/api\/v1\/care\/journey\/[0-9a-f-]{36}$/, route => {
    const wanted = route.request().url().split('/').at(-1);
    return route.fulfill({ headers: { 'X-Skycar-Account': `guest:${wanted}` }, json: { data: { id: wanted, ...pages[wanted]() } } });
  });
  await page.route(`**/api/v1/care/journey/${id}/cleaning-plan`, route => {
    const body = route.request().postDataJSON(); live.actions.push(body);
    if (live.lose === body.action) { live.lose = ''; return route.fulfill({ status: 503, headers, json: { error: { code: 'UNAVAILABLE', message: 'Please retry.', retryable: true } } }); }
    if (body.action === 'next') return route.fulfill({ headers, json: { data: { id: nextId } } });
    if (body.action === 'start') live.plan = { every_weeks: body.every_weeks, active: true, latest: true, last_visit: id, next_visit: null, next_at: new Date(Date.parse(first.starts_at) + body.every_weeks * 7 * DAY).toISOString(), expert_id: usual, address: '1 Synthetic Street' };
    if (body.action === 'skip') live.plan = { ...live.plan, next_at: new Date(Date.parse(live.plan.next_at) + live.plan.every_weeks * 7 * DAY).toISOString() };
    if (body.action === 'stop') live.plan = { ...live.plan, active: false };
    return route.fulfill({ headers, json: { data: { plan: live.plan } } });
  });
  await page.goto(`${origin}/care/journey/${id}`);
  const offerPlan = page.getByRole('region', { name: 'Keep it this clean' });
  await offerPlan.getByRole('radio', { name: 'Every 2 weeks' }).check();
  await look(page, 'plan-offer', offerPlan);
  live.lose = 'start';
  await offerPlan.getByRole('button', { name: 'Clean my car every 2 weeks' }).click();
  await offerPlan.getByText('Please retry.').waitFor();
  await offerPlan.getByRole('button', { name: 'Clean my car every 2 weeks' }).click();
  const plan = page.getByRole('region', { name: 'Your cleaning plan' });
  await plan.getByText('Basic interior, every 2 weeks').waitFor();
  await plan.getByText(date(live.plan.next_at)).waitFor();
  await plan.getByText(/You can book it from/).waitFor();
  assert.equal(await plan.getByRole('button', { name: 'Book my next clean' }).count(), 0, 'too early to book');
  await look(page, 'plan-on', plan);
  const before = live.plan.next_at;
  await plan.getByRole('button', { name: 'Skip this one' }).click();
  await plan.getByText('Skipped. Your plan moves on to the one after.').waitFor();
  assert.notEqual(live.plan.next_at, before); await plan.getByText(date(live.plan.next_at)).waitFor();
  // Stopping asks once, can be taken back, and can be undone afterwards.
  await plan.getByRole('button', { name: 'Stop my plan' }).click(); await plan.getByRole('button', { name: 'Keep my plan' }).click();
  assert.equal(live.plan.active, true);
  await plan.getByRole('button', { name: 'Stop my plan' }).click(); await plan.getByRole('button', { name: 'Yes, stop it' }).click();
  await page.getByRole('region', { name: 'Your plan is stopped' }).getByRole('button', { name: 'Clean my car every 2 weeks' }).click();
  await plan.waitFor();
  assert.deepEqual(live.actions, [{ action: 'start', every_weeks: 2 }, { action: 'start', every_weeks: 2 }, { action: 'skip' }, { action: 'stop' }, { action: 'start', every_weeks: 2 }]);

  // ---- The next visit: usual cleaner first, usual time and address filled in ----
  const usualTime = new Date(Date.parse(at(0)) + 2 * DAY).toISOString();
  live.plan = { ...live.plan, next_at: usualTime };
  await page.reload();
  await page.route(`**/api/v1/care/journey/${nextId}/cleaning?*`, route => route.fulfill({ headers: { 'X-Skycar-Account': `guest:${nextId}` }, json: { data: { times: [-1, 0, 1, 24].map(hours => new Date(Date.parse(usualTime) + hours * 3600000).toISOString()) } } }));
  await plan.getByRole('button', { name: 'Book my next clean' }).click();
  await page.waitForURL(`**/care/journey/${nextId}`);
  await page.getByRole('region', { name: 'Your next regular clean' }).waitFor();
  const cards = page.getByRole('article', { name: /^Quote from/ });
  await cards.first().getByText(/YOUR USUAL CLEANER/).waitFor();
  assert.equal(await cards.first().getAttribute('aria-label'), 'Quote from Synthetic Cleaner 1', 'the usual cleaner comes first, though someone else is free earlier');
  await look(page, 'plan-next-visit');
  await cards.first().getByRole('button', { name: 'Choose a time →' }).click();
  const picker = page.locator('.cleaning-book');
  await picker.getByRole('button', { name: /^Book / }).waitFor();
  assert.equal(await picker.locator('.cleaning-times button[aria-pressed="true"]').count(), 1, 'the usual time is picked already');
  assert.equal(await picker.getByLabel('Service street address').inputValue(), '1 Synthetic Street');
  await look(page, 'plan-next-time', picker);

  assert.deepEqual(errors, []);
  console.log('PASS: a regular clean is offered, chosen, started, skipped, stopped and booked again with the usual cleaner.');
} finally { await browser?.close(); for (const server of servers) server.kill('SIGTERM'); }
