// The goal lists: badges unlock, locked ones show what is next, and My Jobs and the job inbox point there (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { mockSettings } from './technician-settings-mock.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3287, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => sessionStorage.setItem('skycar-opening', '1'));
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account }, errors = [];
  const open = async () => { const page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message)); return page; };
  const fits = async page => { for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };
  const refuse = (status, message) => ({ status, json: { error: { message } } });

  // ---- Customer ----
  let facts = { cars: 1, jobs: 1, services: 1, ratings: 0, saved: 0 }, answer = null;
  const page = await open();
  await page.route('**/api/v1/**', route => route.fulfill(refuse(503, 'Not in this test.')));
  await page.route('**/api/v1/garage/vehicles?*', route => route.fulfill({ json: { data: { items: [], nextCursor: null }, meta: { accountId: account } } }));
  await page.route('**/api/v1/garage/guest-bookings', route => route.fulfill({ headers, json: { data: { waiting: [], added: [] } } }));
  await page.route('**/api/v1/care/requests?*', route => route.fulfill({ json: { data: { items: [], next_cursor: null, evaluated_at: '2026-12-31T00:00:00Z' } } }));
  await page.route('**/api/v1/garage/goals', route => route.fulfill(answer ?? { headers, json: { data: facts } }));
  await page.goto(`${origin}/garage/jobs`);
  const card = page.locator('.goals-card');
  await card.getByText('New badge: First Shine').waitFor(); await card.getByText('2 of 6 unlocked').waitFor();
  await fits(page); await page.screenshot({ path: `${shots}/goals-my-jobs.png`, fullPage: true });
  await card.click();
  await page.getByRole('heading', { name: 'Your goals' }).waitFor();
  const next = page.getByRole('region', { name: 'Rate a technician after a job' });
  await next.getByText('Every honest rating counts, high or low.').waitFor();
  assert.equal(await next.getByRole('link', { name: 'Open My Jobs' }).getAttribute('href'), '/garage/jobs');
  assert.equal(await page.getByText('New badge', { exact: true }).count(), 2);
  assert.equal(await page.locator('.goals-list li').count(), 6); assert.equal(await page.locator('.goals-list li[data-locked]').count(), 4);
  await page.locator('.goals-list li', { hasText: 'Skycar Regular' }).getByText('1 of 5').waitFor();
  await fits(page); await page.screenshot({ path: `${shots}/goals-customer.png`, fullPage: true, style: '.app-dock{display:none}' });
  await page.reload(); await page.getByText('2 of 6').waitFor();
  assert.equal(await page.getByText('New badge', { exact: true }).count(), 0, 'a badge is new once');
  await page.goto(`${origin}/garage/jobs`); await card.getByText('Next: Rate a technician after a job').waitFor();

  facts = { cars: 1, jobs: 9, services: 2, ratings: 3, saved: 1 };
  await page.goto(`${origin}/garage/goals`); await page.getByRole('heading', { name: 'Every badge is yours' }).waitFor();
  answer = refuse(503, 'Your goals could not be loaded. Please try again.');
  await page.reload(); await page.getByRole('alert').getByText('could not be loaded').waitFor();
  answer = null; await page.getByRole('button', { name: 'Try again' }).click(); await page.getByRole('heading', { name: 'Every badge is yours' }).waitFor();
  answer = refuse(403, 'x'); await page.reload(); await page.getByText('Sign in with your customer account to see these goals.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Sign in', exact: true }).getAttribute('href'), '/auth/sign-in?next=%2Fgarage%2Fgoals');
  await page.goto(`${origin}/garage/jobs`); await page.getByRole('heading', { name: 'No requests yet' }).waitFor(); await page.waitForLoadState('networkidle');
  assert.equal(await card.count(), 0, 'My Jobs works without it');

  // ---- The customer's surprise reward, while it is switched on ----
  let cars = [], reward = { percent: 40, earned: false, close: false, address: null, sent_at: null, previous_sent_at: null }; const parcels = [];
  facts = { cars: 1, jobs: 3, services: 1, ratings: 0, saved: 0 }; answer = null;
  await page.unroute('**/api/v1/garage/goals');
  await page.route('**/api/v1/garage/goals', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ headers, json: { data: { ...facts, pack: reward } } });
    parcels.push(route.request().postDataJSON()); const { gift, ...to } = parcels.at(-1); reward = gift === 2 ? { ...reward, friends_gift: { ...reward.friends_gift, address: to } } : { ...reward, address: to };
    return route.fulfill({ headers, json: { data: { saved: true } } });
  });
  const bar = page.locator('.goals-pack').first();
  await page.unroute('**/api/v1/garage/vehicles?*');
  await page.route('**/api/v1/garage/vehicles?*', route => route.fulfill({ json: { data: { items: cars, nextCursor: null }, meta: { accountId: account } } }));
  // No car yet: the way to the bar is setting up the Garage, and nothing says how far it is.
  const open40 = reward; reward = { ...reward, percent: 0, needs_garage: true };
  await page.goto(`${origin}/garage/jobs`); await card.getByText('Set up your Garage to open it.').waitFor(); await fits(page); await card.screenshot({ path: `${shots}/reward-closed-card.png` });
  await card.click(); await page.getByRole('region', { name: 'Unlock your reward bar' }).getByText('Jobs you’ve already finished count too.').waitFor();
  assert.equal(await page.getByRole('progressbar').count(), 0); await fits(page); assert.equal(await page.getByText('Every car has a story').count(), 0, 'one way to add the first car'); await bar.screenshot({ path: `${shots}/reward-closed.png` }); await page.screenshot({ path: `${shots}/reward-closed-page.png`, fullPage: true, style: '.app-dock{display:none}' });
  await bar.getByRole('button', { name: 'Set up my Garage' }).click(); await page.locator('.garage-editor').waitFor(); assert.equal(await bar.count(), 0);
  // With a car the bar is in the Garage.
  await page.route('**/api/v1/garage/vehicles/*/photo*', route => route.fulfill({ status: 204, headers }));
  await page.route('**/api/v1/garage/vehicles/*/picture*', route => route.fulfill({ status: 204, headers }));
  reward = { ...open40, bonus: { car_points: 50, cars_max: 2, cars: 0, friend_points: 250, friends: 0, invite: true }, dots: { total: 8, reached: 3 }, friends_gift: { needed: 5, friends: 0, earned: false, address: null, sent_at: null, invite: true } }; cars = [{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', make: 'Toyota', model: 'Corolla', variant: null, year: 2021, year_to: null, registration: null, registration_state: null, body_style: 'hatch', colour: 'white', revision: 1, archived_at: null }];
  await page.goto(`${origin}/garage/goals`); await page.locator('.reward-card').getByText('A reward from Skycar').waitFor(); await page.locator('.reward-card').click();
  await page.getByRole('region', { name: 'A reward from Skycar' }).getByText('The bar grows with every finished job.').waitFor();
  await fits(page); await bar.screenshot({ path: `${shots}/reward-locked.png` }); await page.locator('.own-photo').waitFor(); await page.waitForLoadState('networkidle'); await page.screenshot({ path: `${shots}/reward-garage.png`, fullPage: true, style: '.app-dock{display:none}' });
  await bar.getByText('5 dots to go · 1 friend = 1 dot').waitFor(); assert.equal(await bar.locator('.reward-track>b').count(), 8); assert.equal(await bar.locator('.reward-track>b[data-on]').count(), 3);
  const five = page.getByRole('region', { name: 'Bring 5 friends, get a gift' }); await five.getByText('0 of 5').waitFor(); assert.equal(await five.getByRole('link').count(), 0, 'one way to invite is enough');
  const sooner = page.getByRole('region', { name: 'Get there sooner' });
  assert.equal(await sooner.getByRole('link', { name: /Invite a friend/ }).getAttribute('href'), '/garage/invite');  await sooner.getByText('+250 points').waitFor();
  await sooner.getByRole('button', { name: /Add another car.*50 points/ }).click(); await page.locator('.garage-editor').waitFor();
  reward = { ...reward, percent: 57, dots: { total: 8, reached: 4 }, friends_gift: { ...reward.friends_gift, friends: 1 }, bonus: { ...reward.bonus, cars: 2, friends: 1, invite: true } };
  await page.goto(`${origin}/garage`); await sooner.getByText('100 bonus points are yours.').waitFor(); await sooner.getByText('1 friend counts already.').waitFor(); await page.locator('.reward-track>b[data-new]').waitFor(); assert.equal(await page.locator('.reward-track>b[data-new]').count(), 1, 'only the new dot lights up'); assert.equal(await five.locator('li[data-on]').count(), 1); await page.waitForTimeout(1200); await five.screenshot({ path: `${shots}/friends-locked.png`, style: '.app-dock{display:none}' }); assert.equal(await sooner.getByRole('button').count(), 0);
  await fits(page); await bar.screenshot({ path: `${shots}/reward-bonus-done.png`, style: '.app-dock{display:none}' });
  reward = { ...reward, percent: 78, close: true, dots: { total: 8, reached: 6 } };
  await page.goto(`${origin}/garage/jobs`); await card.getByText('You’re close to unlocking a reward').waitFor(); await card.getByText('2 dots to go.').waitFor();
  await fits(page); await card.screenshot({ path: `${shots}/reward-close.png` });
  await card.click(); await page.getByRole('region', { name: 'You’re close to unlocking a reward' }).waitFor();
  reward = { ...reward, percent: 100, earned: true, close: false, bonus: undefined, dots: { total: 8, reached: 8 } };
  await page.goto(`${origin}/garage/jobs`); await card.getByText('You’ve unlocked a reward').waitFor(); await card.click();
  await page.locator('.goals-pack[data-unlocking]').waitFor(); await page.waitForTimeout(1800);
  await fits(page); await bar.screenshot({ path: `${shots}/reward-ready.png` });
  await page.reload(); await bar.getByRole('button', { name: 'Collect' }).waitFor(); assert.equal(await page.locator('.goals-pack[data-unlocking]').count(), 0, 'the unlock plays once');
  await bar.getByRole('button', { name: 'Collect' }).click();
  for (const [label, value] of [['Name on the parcel', 'Sam Example'], ['Street address or PO Box', '1 Test Street'], ['Suburb', 'Adelaide'], ['Postcode', '5000']]) await bar.getByLabel(label).fill(value);
  await bar.getByLabel('State').selectOption('SA'); await fits(page);
  await page.evaluate(() => dispatchEvent(new Event('focus'))); await page.waitForTimeout(500); await bar.waitFor(); assert.equal(await bar.getByLabel('Suburb').inputValue(), 'Adelaide', 'switching apps keeps a half-typed address');
  assert.ok(await bar.evaluate(box => [...box.querySelectorAll('input,select,button')].every(item => item.getBoundingClientRect().right <= box.getBoundingClientRect().right - 12)), 'the form stays inside its panel'); await bar.screenshot({ path: `${shots}/reward-address.png` });
  await bar.getByRole('button', { name: 'Send it here' }).click(); await bar.getByText('Adelaide SA 5000').waitFor(); assert.equal(parcels.length, 1);
  assert.equal(await five.getByRole('link', { name: 'Invite a friend' }).getAttribute('href'), '/garage/invite', 'inviting goes on once the bar is full');
  // Five friends: a second surprise with its own address.
  reward = { ...reward, friends_gift: { ...reward.friends_gift, friends: 5, earned: true } };
  await page.goto(`${origin}/garage/jobs`); await card.getByText('You’ve unlocked a gift').waitFor(); await card.click();
  const thanks = page.getByRole('region', { name: 'You’ve unlocked a gift' }); await fits(page); await thanks.screenshot({ path: `${shots}/friends-ready.png`, style: '.app-dock{display:none}' });
  await thanks.getByRole('button', { name: 'Collect' }).click();
  for (const [label, value] of [['Name on the parcel', 'Sam Example'], ['Street address or PO Box', '1 Test Street'], ['Suburb', 'Glenelg'], ['Postcode', '5045']]) await thanks.getByLabel(label).fill(value);
  await thanks.getByLabel('State').selectOption('SA'); await thanks.getByRole('button', { name: 'Send it here' }).click(); await thanks.getByText('Glenelg SA 5045').waitFor();
  assert.equal(parcels.at(-1).gift, 2); await bar.getByText('Adelaide SA 5000').waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /\$|spen[dt]/i, 'no amount and no spending'); assert.doesNotMatch(await page.locator('main').innerText(), /2,?000/);

  // ---- Technician ----
  const tech = await open();
  await tech.route('**/api/v1/technician/**', route => route.fulfill(refuse(503, 'Not in this test.')));
  await tech.route('**/api/v1/technician/goals', route => route.fulfill({ headers, json: { data: { photo: 1, hours: 5, jobs: 14, ratings: 9 } } }));
  await mockSettings(tech, account);
  await tech.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { jobs: [], has_more: false,
    profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Panel Care', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' } } } }));
  await tech.goto(`${origin}/technician/profile`);
  await tech.getByText('New badge: Skycar Ten').waitFor(); await fits(tech);
  await tech.locator('.goals-card').screenshot({ path: `${shots}/goals-inbox.png` });
  await tech.locator('.goals-card').click();
  await tech.getByRole('region', { name: 'Finish 50 jobs' }).getByText('Unlocks “Skycar Silver” · 14 of 50').waitFor();
  assert.equal(await tech.locator('.goals-list li[data-locked]').count(), 2);
  await fits(tech); await tech.screenshot({ path: `${shots}/goals-technician.png`, fullPage: true });

  // ---- The surprise reward, while it is switched on ----
  let pack = { percent: 64, earned: false, close: false, address: null, sent_at: null, previous_sent_at: null }, refusal = true;
  const asked = [];
  await tech.unroute('**/api/v1/technician/goals');
  await tech.route('**/api/v1/technician/goals', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ headers, json: { data: { photo: 1, hours: 5, jobs: 6, ratings: 4, pack } } });
    if (refusal) { refusal = false; return route.fulfill(refuse(503, 'That could not be loaded or saved. Please try again.')); }
    asked.push(route.request().postDataJSON()); pack = { ...pack, address: asked.at(-1) };
    return route.fulfill({ headers, json: { data: { saved: true } } });
  });
  await tech.reload();
  const parcel = tech.locator('.goals-pack');
  await tech.getByRole('region', { name: 'A gift from Skycar' }).getByText('The bar fills as you finish jobs.').waitFor();
  assert.equal(await parcel.getByRole('progressbar').getAttribute('value'), '64'); assert.equal(await parcel.locator('.reward-medal[data-locked]').count(), 1);
  assert.equal(await parcel.getByRole('button').count(), 0, 'nothing to collect yet');
  await fits(tech); await tech.screenshot({ path: `${shots}/pack-locked.png`, fullPage: true });
  await tech.goto(`${origin}/technician/profile`); await tech.locator('.goals-card').getByText('A gift from Skycar').waitFor(); await fits(tech);
  await tech.locator('.goals-card').screenshot({ path: `${shots}/pack-inbox.png` });
  pack = { ...pack, percent: 100, earned: true };
  await tech.goto(`${origin}/technician/profile`); await tech.getByText('You’ve unlocked a gift').waitFor(); await fits(tech);
  await tech.locator('.goals-card').click();
  await tech.getByRole('region', { name: 'You’ve unlocked a gift' }).waitFor(); assert.equal(await parcel.locator('.reward-medal[data-locked]').count(), 0);
  await tech.locator('.goals-pack[data-unlocking]').waitFor(); await tech.waitForTimeout(1800);
  await fits(tech); await tech.screenshot({ path: `${shots}/pack-ready.png`, fullPage: true });
  await parcel.getByRole('button', { name: 'Collect' }).click();
  await parcel.getByRole('button', { name: 'Send it here' }).click();
  await parcel.getByText('Enter the 4-digit postcode.').waitFor(); assert.equal(asked.length, 0);
  for (const [label, value] of [['Name on the parcel', 'Sam Example'], ['Street address or PO Box', '1 Test Street'], ['Suburb', 'Adelaide'], ['Postcode', '5000']]) await parcel.getByLabel(label).fill(value);
  await parcel.getByLabel('State').selectOption('SA');
  assert.equal(await parcel.locator('.pack-wrong').count(), 0, 'a hint goes away once its field is filled in');
  await fits(tech); await tech.screenshot({ path: `${shots}/pack-earned.png`, fullPage: true });
  await parcel.getByRole('button', { name: 'Send it here' }).click();
  await parcel.getByRole('alert').getByText('Please try again.').waitFor();
  assert.equal(await parcel.getByLabel('Suburb').inputValue(), 'Adelaide', 'a failed try keeps the address');
  await parcel.getByRole('button', { name: 'Send it here' }).click();
  await parcel.getByText('Adelaide SA 5000').waitFor();
  assert.deepEqual(asked, [{ name: 'Sam Example', street: '1 Test Street', suburb: 'Adelaide', state: 'SA', postcode: '5000' }]);
  await parcel.getByRole('button', { name: 'Change the address' }).click(); assert.equal(await parcel.getByLabel('Suburb').inputValue(), 'Adelaide');
  // Posted: the bar starts again for the next gift.
  pack = { percent: 12, earned: false, close: false, address: null, sent_at: null, previous_sent_at: '2027-01-05T02:00:00Z' };
  await tech.reload(); await tech.getByRole('region', { name: 'Your next gift from Skycar' }).getByText('We posted your last gift on 5 January 2027.').waitFor();
  assert.equal(await parcel.locator('.reward-medal[data-locked]').count(), 1); assert.equal(await parcel.getByRole('button').count(), 0);
  await fits(tech); await tech.screenshot({ path: `${shots}/pack-next.png`, fullPage: true });
  pack = { ...pack, percent: 100, earned: true, sent_at: '2027-06-05T02:00:00Z' };
  await tech.reload(); await tech.getByRole('region', { name: 'Your gift is on its way' }).getByText('We posted it on 5 June 2027.').waitFor();
  assert.doesNotMatch(await tech.locator('main').innerText(), /turnover|\$/i);

  // ---- Staff ----
  const staff = await open(), at = '2027-01-04T02:00:00.123456+00:00', marks = [];
  const item = (n, name, more) => ({ person_id: `${n}1111111-1111-4111-8111-111111111111`, gift: 1, name, total_cents: 512000, address: null, asked_at: null, sent_at: null, ...more });
  let packs = [item(1, 'Synthetic Panel Care', { address: asked[0], asked_at: at }), item(2, 'Synthetic Detailing', { gift: 2, total_cents: 1512000 }), item(3, 'Synthetic Wheels', { asked_at: at, sent_at: at })], on = true;
  await staff.route('**/api/v1/operations/**', route => route.fulfill(refuse(503, 'Not in this test.')));
  await staff.route('**/api/v1/operations/technician-applications', route => route.fulfill({ json: { data: { applications: [] } } }));
  await staff.route('**/api/v1/operations/technician-packs', route => {
    if (route.request().method() === 'POST') { marks.push(route.request().postDataJSON()); packs = packs.map(one => one.person_id === marks[0].person_id ? { ...one, address: null, sent_at: at } : one); return route.fulfill({ json: { data: { saved: true } } }); }
    return route.fulfill({ json: { data: { on, packs } } });
  });
  await staff.goto(`${origin}/operations/technicians`);
  const post = staff.getByRole('region', { name: 'Gifts to post' });
  await post.getByText('Adelaide SA 5000').waitFor(); await post.getByText('Hasn’t given a postal address yet.', { exact: false }).waitFor();
  await fits(staff); await post.screenshot({ path: `${shots}/pack-staff.png` });
  await post.getByRole('button', { name: 'Mark as sent: Synthetic Panel Care' }).click(); assert.equal(marks.length, 0);
  await post.getByRole('button', { name: 'Yes, it’s posted' }).click();
  await post.getByText('Synthetic Panel Care’s gift is marked as sent.').waitFor(); await post.getByText('Sent already (2)').waitFor();
  assert.deepEqual(marks, [{ person_id: packs[0].person_id, asked_at: at }]);
  await staff.route('**/api/v1/operations/customer-rewards', route => route.fulfill({ json: { data: { on: true, packs: [1, 2].map(gift => item(5, 'Sam Example', { gift, total_cents: 214000, address: asked[0], asked_at: at })) } } }));
  await staff.reload(); const customers = staff.getByRole('region', { name: 'Customer rewards to post' }); await customers.getByText('Adelaide SA 5000').first().waitFor(); await customers.getByRole('button', { name: 'Mark as sent: Sam Example, gift for five friends' }).click(); assert.equal(await customers.getByRole('button', { name: 'Yes, it’s posted' }).count(), 1, 'each on its own'); await customers.screenshot({ path: `${shots}/reward-staff.png` });
  await staff.unroute('**/api/v1/operations/customer-rewards');
  on = false; packs = [packs[1]]; await staff.reload(); await staff.getByRole('heading', { name: 'Nothing to review' }).waitFor(); await staff.waitForLoadState('networkidle');
  assert.equal(await post.count(), 0, 'switched off, nobody is listed who hasn’t asked');

  assert.deepEqual(errors, []);
  console.log('PASS: goals unlock badges for customers and technicians, the job pages point to them, and a technician’s surprise reward is collected and sent.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
