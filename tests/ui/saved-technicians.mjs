// Mocked browser acceptance: rate and keep a technician once the job is done and paid, see the list, and ask them first next time.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { coverageRoute } from './support/coverage-fixture.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = 'http://127.0.0.1:3217', id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', away = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const account = `guest:${id}`, shots = process.env.SCREENSHOT_DIR;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3217'], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
  assert.ok(ready, 'server started');
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const shot = (name, target = page) => shots ? target.screenshot({ path: `${shots}/${name}.png` }) : null;
  const fits = async () => {
    for (const width of [320, 1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `fits ${width}px`);
    }
  };
  const now = new Date().toISOString(), later = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const facts = { rating_average: 4.8, rating_count: 12, jobs_completed: 34, next_available: '2027-01-07' };
  const headers = { 'X-Skycar-Account': account };
  let state = 'completed', review = 'awaiting_review', payment = 'held', rated = false, saved = false, googleLink = 'https://g.page/r/Synthetic123/review', asked, quotes = [], openedToAll = 0;
  const quote = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', expert_id: expert, expert_name: 'Paint Studio', expert_description: 'Repairer', scope_summary: 'Bumper scratch repair', total_price_cents: 55000, currency: 'AUD', status: 'issued', expires_at: later(24), starts_at: later(48), ends_at: later(52) };
  await page.route(`**/api/v1/care/journey/${id}`, route => {
    if (route.request().method() === 'POST') {
      review = 'confirmed';
      return route.fulfill({ json: { data: { id, state, revision: 4, review_state: 'confirmed', replayed: false } }, headers });
    }
    return route.fulfill({ headers, json: { data: { id, kind: 'guest', state, revision: 3, request: { vehicle: 'Mazda 3 2021', service: 'repair', description: 'Scratch on the front bumper', created_at: now },
      details: { name: 'Test Customer', phone: '0400000000', suburb: 'Adelaide', postcode: '5000' }, quotes: state === 'completed' ? [{ ...quote, status: 'selected' }] : quotes, selected_quote_id: state === 'completed' ? quote.id : null, appointment: null, events: [], photos: [], completion_photos: [],
      completion_review: { state: state === 'completed' ? review : null, ...(review === 'issue_reported' && state === 'completed' ? { issue_details: 'The paint has a run in it.' } : {}) },
      payment: state !== 'completed' ? { status: 'not_requested' } : payment === 'held' ? { status: 'held', amount_cents: 55000, held_at: now } : { status: payment, amount_cents: 55000, refunded_at: null },
      ...(review === 'confirmed' ? { technician_review: rated ? 'submitted' : 'available' } : {}), ...(asked ? { asked_first: asked } : {}) } } });
  });
  await page.route(`**/api/v1/care/journey/${id}/problem`, route => route.fulfill({ json: { data: { open: null, last: null, visits: [] } }, headers }));
  await page.route(`**/api/v1/care/journey/${id}/review`, route => {
    if (route.request().method() === 'POST') { assert.deepEqual(route.request().postDataJSON(), { stars: 5, comment: '', account }); rated = true; return route.fulfill({ json: { data: { submitted: true } }, headers }); }
    return route.fulfill({ json: { data: { expert: 'Paint Studio', expert_id: expert, eligible: true, submitted: rated, saved, google_review: googleLink } }, headers });
  });
  await page.route(`**/api/v1/care/journey/${id}/saved-technician`, route => { const body = route.request().postDataJSON(); assert.deepEqual(Object.keys(body).sort(), ['account', 'keep']); saved = body.keep; return route.fulfill({ json: { data: { saved } }, headers }); });
  await page.route(`**/api/v1/care/journey/${id}/ask-everyone`, route => { assert.deepEqual(route.request().postDataJSON(), { account }); openedToAll++; asked = { ...asked, waiting: false }; return route.fulfill({ json: { data: { asked: true } }, headers }); });

  // Nothing to rate until the customer has checked the work. Then the prompt comes to them.
  const prompt = page.getByRole('region', { name: 'Rate your technician' });
  await page.goto(`${origin}/care/journey/${id}`);
  await page.getByRole('button', { name: /^Sign off the /  }).waitFor();
  assert.equal(await prompt.count(), 0);
  await page.getByRole('button', { name: /^Sign off the /  }).click();
  await prompt.getByRole('heading', { name: 'Rate your technician' }).waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === 'Rate your technician');
  assert.ok(await prompt.getByRole('heading').evaluate(node => { const box = node.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; }), 'the prompt is on screen');
  assert.equal(await page.getByRole('link', { name: 'Review your technician' }).count(), 0, 'asked once, not twice');
  await prompt.getByRole('radio', { name: '5 stars' }).check();
  await fits();
  await shot('rate', prompt);
  await prompt.getByRole('button', { name: 'Publish review' }).click();
  await prompt.getByRole('heading', { name: 'Thanks for your rating' }).waitFor();
  await prompt.getByRole('button', { name: 'Keep this technician for your next service' }).click();
  await prompt.getByText('Paint Studio is saved for your next service.').waitFor();
  await fits();
  await shot('kept', prompt);

  // Everyone who rated is asked for a Google review in the same words. Opening it is noted once, so no email follows.
  const google = prompt.getByRole('link', { name: 'Review Skycar on Google' });
  const opens = [];
  await page.route(`**/api/v1/care/journey/${id}/review/google`, route => { opens.push(route.request().postDataJSON()); return route.fulfill({ json: { data: { opened: true } }, headers }); });
  await page.context().route('https://g.page/**', route => route.fulfill({ contentType: 'text/html', body: 'Google' }));
  const [popup] = await Promise.all([page.context().waitForEvent('page'), google.click()]);
  assert.equal(popup.url(), googleLink);
  await popup.close();
  assert.deepEqual(opens, [{ account }]);
  googleLink = null;
  await page.reload();
  await prompt.getByRole('heading', { name: 'Thanks for your rating' }).waitFor();
  assert.equal(await google.count(), 0, 'nobody is asked while Skycar has no Google profile');

  // The link in the reminder email.
  const stops = [];
  await page.route('**/api/v1/care/reviews/stop', route => { stops.push(route.request().postDataJSON()); return route.fulfill(stops.length === 1 ? { status: 503, json: { error: {} } } : { json: { data: { stopped: true } } }); });
  await page.goto(`${origin}/care/reviews/stop?booking=${id}&key=${'a'.repeat(64)}`);
  const stop = page.getByRole('button', { name: 'Stop review emails' });
  await stop.click();
  await page.getByText('That didn’t go through. Please try again.').waitFor();
  await shot('stop');
  await stop.click();
  await page.getByRole('heading', { name: 'You won’t get review emails' }).waitFor();
  assert.deepEqual(stops.at(-1), { booking: id, key: 'a'.repeat(64) });
  await page.goto(`${origin}/care/journey/${id}`);

  // Hidden while a problem or refund is open. The rating already given is not touched.
  review = 'issue_reported';
  await page.reload();
  await page.getByRole('heading', { name: 'You reported a problem' }).waitFor();
  assert.equal(await prompt.count(), 0);
  review = 'confirmed'; payment = 'refunding';
  await page.reload();
  await page.getByRole('heading', { name: 'Your job is finished' }).waitFor();
  assert.equal(await prompt.count(), 0);

  // The saved list.
  const removed = [], list = [{ expert_id: expert, name: 'Paint Studio', services: ['repair'], profile: facts, can_take: true }, { expert_id: away, name: 'Dent Workshop', services: ['repair'], profile: { ...facts, rating_average: null, rating_count: 0, jobs_completed: 1 }, can_take: false }];
  const lookups = [];
  await page.route('**/api/v1/care/saved-technicians*', route => {
    if (route.request().method() === 'DELETE') { removed.push(route.request().postDataJSON().expert_id); return route.fulfill({ json: { data: { removed: true } } }); }
    lookups.push(new URL(route.request().url()).search);
    return route.fulfill({ json: { data: { technicians: list.filter(item => !removed.includes(item.expert_id)) } } });
  });
  await page.goto(`${origin}/care/technicians`);
  await page.getByRole('heading', { name: 'Paint Studio' }).waitFor();
  await page.getByText('34 jobs completed').waitFor();
  await fits();
  await shot('list');

  // Booking again: nobody is chosen unless the customer picks them, and only someone who can take this job.
  const coverage = coverageRoute();
  await page.route(coverage.pattern, coverage.handler);
  const sent = [];
  await page.route('**/api/v1/care/guest-requests', route => { sent.push(JSON.parse(route.request().postData())); return route.fulfill({ status: 201, json: { data: { id, stage: 'request_received', created_at: now } } }); });
  const book = async pick => {
    await page.goto(`${origin}/care/request`);
    await page.getByLabel('Your car').fill('Mazda 3 2021');
    await page.getByLabel('What would you like done?').fill('Scratch on the front bumper');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Suburb').fill('Adelaide'); await page.getByLabel('Postcode').fill('5000');
    await page.getByRole('button', { name: 'Continue' }).click();
    const choice = page.getByRole('group', { name: 'Who should we ask?' });
    await choice.waitFor();
    assert.ok(await choice.getByRole('radio', { name: /All matching technicians/ }).isChecked());
    assert.ok(await choice.getByRole('radio', { name: /Dent Workshop/ }).isDisabled());
    if (pick) await choice.getByRole('radio', { name: /Paint Studio first/ }).check();
    await page.getByLabel('Name').fill('Test Customer'); await page.getByLabel('Email').fill('test@example.com'); await page.getByLabel('Phone').fill('0400000000');
    if (pick) { await fits(); await choice.scrollIntoViewIfNeeded(); await shot('choose', choice); }
    await page.getByLabel(/I agree/).check();
    await page.getByRole('button', { name: 'Send my request' }).click();
    await page.getByRole('heading', { name: 'Your request is in.' }).waitFor();
  };
  await book(false); await book(true);
  assert.deepEqual(sent.map(body => [body.saved_technician, 'saved_choice' in body]), [[undefined, false], [expert, false]]);
  assert.ok(lookups.includes('?service=repair&postcode=5000'));

  // Waiting for them, then opening the job to everyone.
  state = 'review'; asked = { name: 'Paint Studio', until: later(24), waiting: true };
  await page.goto(`${origin}/care/journey/${id}`);
  const panel = page.getByRole('region', { name: 'Your saved technician' });
  await panel.getByRole('heading', { name: 'You asked Paint Studio first' }).waitFor();
  await fits();
  await shot('asked', panel);
  state = 'quotes_ready'; quotes = [quote];
  await page.reload();
  await panel.getByRole('heading', { name: 'Paint Studio has sent you a quote' }).waitFor();
  await panel.getByRole('button', { name: 'Ask other technicians too' }).click();
  await panel.getByText('We’ve asked other technicians as well as Paint Studio.').waitFor();
  assert.equal(openedToAll, 1);
  asked = { name: 'Paint Studio', until: null, waiting: false };
  await page.reload();
  await panel.getByText(/isn’t available for this job right now/).waitFor();

  await page.goto(`${origin}/care/technicians`);
  await page.getByRole('button', { name: 'Remove Paint Studio' }).click();
  await page.getByRole('heading', { name: 'Paint Studio' }).waitFor({ state: 'detached' });
  assert.deepEqual(removed, [expert]);
  assert.deepEqual(errors, []);
  console.log('PASS: the rating comes up once the job is confirmed and paid, a technician can be kept and removed, and is asked first only when chosen.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
