import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CAR_SIZES, CLEANING_PACKAGES, PAY_WITHIN_MINUTES, TIME_CHOICES, cleaningScope, customerOffers, durationText, readCleaningChoice, readCleaningPricesCommand, readCustomerOffers, sizeForStyle, timesByDay } from '../../src/domain/care/cleaning.mjs';
import { createCleaningPricesHandlers } from '../../src/server/technician/cleaning-prices-http.mjs';
import { dispatchJobs } from '../../src/server/care/job-dispatch.mjs';
import { guestHandler } from '../../src/server/care/guest-http.mjs';

const migration = readFileSync('supabase/migrations/20270121090000_care_cleaning_prices.sql', 'utf8');
const plansMigration = readFileSync('supabase/migrations/20270206090000_care_cleaning_plans.sql', 'utf8');
const added = [...plansMigration.match(/package = any \(array\[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
const price = { package: 'inside_out', size: 'medium', price_cents: 10000, minutes: 90 };

test('packages, sizes and limits match the database', () => {
  const list = name => [...migration.match(new RegExp(`${name} text not null check \\(${name} in \\(([^)]*)\\)`))[1].matchAll(/'(\w+)'/g)].map(m => m[1]).sort();
  assert.deepEqual(CLEANING_PACKAGES.map(p => p.id).sort(), [...list('package'), ...added].sort());
  assert.deepEqual(CAR_SIZES.map(s => s.id).sort(), list('size'));
  assert.ok(TIME_CHOICES.every(minutes => minutes >= 30 && minutes <= 600 && minutes % 15 === 0));
  assert.ok(CLEANING_PACKAGES.every(p => TIME_CHOICES.includes(p.minutes)));
  assert.equal(PAY_WITHIN_MINUTES, 60);
  assert.equal(migration.match(/interval '1 hour'/g).length, 2);
  for (const pack of CLEANING_PACKAGES) for (const size of CAR_SIZES) assert.ok(cleaningScope(pack.id, size.id).length <= 2000);
  assert.match(cleaningScope('exterior', 'small'), /^Exterior clean, small car\. Hand wash and dry\./);
});

test('choices and price lists are read strictly', () => {
  assert.deepEqual(readCleaningChoice({ package: 'exterior', size: 'large' }), { package: 'exterior', size: 'large' });
  for (const bad of [null, {}, { package: 'exterior' }, { package: 'x', size: 'large' }, { package: 'exterior', size: 'large', price: 1 }]) assert.throws(() => readCleaningChoice(bad));
  assert.deepEqual(readCleaningPricesCommand({ prices: [price] }), [price]);
  for (const bad of [{ ...price, price_cents: 1999 }, { ...price, price_cents: 500001 }, { ...price, price_cents: 100.5 }, { ...price, minutes: 50 }, { ...price, extra: 1 }]) assert.throws(() => readCleaningPricesCommand({ prices: [bad] }));
  assert.throws(() => readCleaningPricesCommand({ prices: [price, price] }));
});

test('customers see totals with the fee and GST, never the technician’s own price', () => {
  const [offer] = readCustomerOffers(customerOffers([{ expert_id: 'e', name: 'Synthetic', package: 'exterior', price_cents: 10000, minutes: 45, next_start: '2027-01-08T00:00:00Z', rating_average: '4.5', rating_count: 2 }]));
  assert.equal(offer.total_cents, 12650);
  assert.equal(offer.rating_average, 4.5);
  assert.ok(!('price_cents' in offer));
});

test('small helpers', () => {
  assert.deepEqual(['hatch', 'sedan', 'suv', 'ute', 'van', null].map(sizeForStyle), ['small', 'medium', 'medium', 'large', 'large', 'medium']);
  assert.deepEqual([45, 60, 90].map(durationText), ['45 min', '1 hr', '1 hr 30 min']);
  // 13:30 UTC is midnight in Adelaide in January.
  assert.deepEqual(timesByDay(['2027-01-08T13:00:00Z', '2027-01-08T13:30:00Z']).map(d => d.times.length), [1, 1]);
});

test('only the signed-in technician saves, from Skycar', async () => {
  const saved = [];
  const handlers = createCleaningPricesHandlers({
    read: async () => ({ account: 'a', data: { open: true, offers_cleaning: true, prices: [price] } }),
    save: async (prices, account) => { saved.push([prices, account]); return { account, data: { open: true, offers_cleaning: true, prices } }; },
  }, { origin: 'https://skycar.test', logger: { info() {}, error() {} } });
  const put = (body, headers = {}) => handlers.save(new Request('https://skycar.test/x', { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'https://skycar.test', 'X-Skycar-Account': 'a', ...headers }, body: JSON.stringify(body) }));
  assert.equal((await handlers.read(new Request('https://skycar.test/x'))).headers.get('X-Skycar-Account'), 'a');
  assert.equal((await put({ prices: [price] })).status, 200);
  assert.equal((await put({ prices: [price] }, { Origin: 'https://elsewhere.test' })).status, 403);
  assert.equal((await put({ prices: [{ ...price, price_cents: 5 }] })).status, 400);
  assert.deepEqual(saved, [[[price], 'a']]);
});

test('listed prices are added right after a job is sent out, only while switched on', async () => {
  const calls = [];
  const db = { rpc: async (name, args) => { calls.push([name, args.p_journey ?? args.p_id]); return { data: name === 'care_due_job_dispatches' ? [] : { added: 1 }, error: null }; } };
  await dispatchJobs({ db, id: 'job', listPrices: true });
  await dispatchJobs({ db, id: 'job' });
  assert.deepEqual(calls.filter(c => c[1]), [['care_dispatch_job', 'job'], ['care_cleaning_refresh', 'job'], ['care_dispatch_job', 'job']]);
});

test('the chosen package travels beside the request details', async () => {
  let seen;
  const id = '11111111-1111-4111-8111-111111111111';
  const handler = guestHandler({ enabled: () => true, save: async (...args) => { seen = args; return { id, stage: 'request_received', created_at: '2027-01-08T00:00:00.000Z' }; } });
  const body = { name: 'Synthetic', email: 's@example.com', phone: '0400000000', suburb: 'Synthetic', postcode: '5000', vehicle: 'Synthetic car', service: 'cleaning', description: 'Inside and out.', preferred_window: 'flexible', consent: true, cleaning: { package: 'inside_out', size: 'medium' } };
  const response = await handler(new Request('https://skycar.test/x', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://skycar.test', 'Idempotency-Key': id }, body: JSON.stringify(body) }));
  assert.equal(response.status, 201, await response.text());
  assert.ok(!('cleaning' in seen[1]));
  assert.deepEqual(seen[7], body.cleaning);
});
