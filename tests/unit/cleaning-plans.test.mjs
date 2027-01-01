import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLEANING_PACKAGES, PLAN_WEEKS, cleaningWish, readCleaningPlan, readPlanWeeks, usualTime } from '../../src/domain/care/cleaning.mjs';
import { nextVisitKey, nextVisitPayload } from '../../src/server/care/cleaning-plan-key.mjs';
import { remindCleans } from '../../src/server/care/cleaning-reminders.mjs';
import { guestInput, guestKey } from '../../src/domain/care/guest.mjs';

const migration = readFileSync('supabase/migrations/20270206090000_care_cleaning_plans.sql', 'utf8');
const plan = { every_weeks: 2, active: true, latest: true, last_visit: 'a', next_visit: null, next_at: '2027-01-14T22:30:00+00:00', expert_id: 'e', address: '1 Synthetic Street' };

test('what repeats, and how often, matches the database', () => {
  const repeats = migration.match(/select p_package in \(([^)]*)\)/)[1].match(/\w+/g);
  assert.deepEqual(CLEANING_PACKAGES.filter(item => item.regular).map(item => item.id).sort(), repeats.sort());
  assert.ok(migration.includes(`check (every_weeks in (${PLAN_WEEKS.join(', ')}))`));
  assert.ok(CLEANING_PACKAGES.every(item => item.leaves));
  assert.deepEqual([undefined, null, 2, 4].map(readPlanWeeks), [null, null, 2, 4]);
  for (const bad of [0, 1, 3, '2', true]) assert.throws(() => readPlanWeeks(bad));
});

test('a package and rhythm from an address are checked, and only regular cleans repeat', () => {
  assert.equal(cleaningWish({ package: 'basic_interior', every: '4' }), '&package=basic_interior&every=4');
  assert.equal(cleaningWish({ package: 'pre_sale', every: '4' }), '&package=pre_sale');
  assert.equal(cleaningWish({ package: '"><script>', every: '9' }), '');
  assert.equal(cleaningWish({}), '');
});

test('a plan is read strictly', () => {
  assert.deepEqual(readCleaningPlan(plan), plan);
  for (const bad of [null, {}, { ...plan, every_weeks: 3 }, { ...plan, next_at: 'soon' }, { ...plan, active: 'yes' }]) assert.equal(readCleaningPlan(bad), null);
});

test('the usual time, or the closest on the same day', () => {
  // 22:30 UTC on 14 January is 9 am on the 15th in Adelaide.
  const times = ['2027-01-14T21:30:00Z', '2027-01-14T23:30:00Z', '2027-01-15T22:30:00Z'];
  assert.equal(usualTime([...times, '2027-01-14T22:30:00Z'], plan.next_at), '2027-01-14T22:30:00Z');
  assert.equal(usualTime(times, plan.next_at), times[0]);
  assert.equal(usualTime([times[2]], plan.next_at), null, 'never another day without asking');
  assert.equal(usualTime(times, 'soon'), null);
});

test('the next visit repeats the last one with the latest contact details, under one steady key', () => {
  const payload = { name: 'Old Name', email: 'a@example.com', phone: '0400000000', suburb: 'Synthetic', postcode: '5000', vehicle: 'Synthetic car', service: 'cleaning', description: 'Basic interior.', preferred_window: 'flexible', consent: true };
  const next = nextVisitPayload({ payload, details: { name: 'New Name', postcode: '5067', address: '1 Synthetic Street' }, description: payload.description });
  assert.deepEqual(next, { ...payload, name: 'New Name', postcode: '5067' });
  assert.deepEqual(guestInput(next), next);
  const garage = nextVisitPayload({ payload: null, details: { name: 'New Name', phone: '0400000000', suburb: 'Synthetic', postcode: '5000' }, description: payload.description });
  assert.ok(!('email' in garage) && !('vehicle' in garage));
  const key = nextVisitKey('secret', 'plan', 1, next);
  assert.equal(guestKey(key), key);
  assert.equal(nextVisitKey('secret', 'plan', 1, next), key);
  assert.equal(new Set([key, nextVisitKey('secret', 'plan', 2, next), nextVisitKey('other', 'plan', 1, next), nextVisitKey('secret', 'plan', 1, payload)]).size, 4);
});

test('each visit is mentioned once; only a failure that may pass is tried again', async () => {
  const outcomes = ['sent', 'retry', 'skipped'], sent = [], marked = [];
  const db = { rpc: async (name, args) => {
    if (name === 'care_cleaning_plans_due') return { data: [1, 2, 3].map(n => ({ plan_id: `p${n}`, journey_id: `${n}1111111-1111-4111-8111-111111111111`, next_at: plan.next_at, email: 's@example.com' })), error: null };
    marked.push(args.p_plan); return { error: null };
  } };
  const summary = await remindCleans({ db, baseUrl: 'https://skycar.test', send: async message => { sent.push(message); return { outcome: outcomes[sent.length - 1] }; } });
  assert.deepEqual(summary, { reminded: 1, failed: 2 });
  assert.deepEqual(marked, ['p1', 'p3']);
  assert.equal(sent[0].idempotencyKey, `skycar-clean-due-p1-${Date.parse(plan.next_at)}`);
  assert.match(sent[0].text, /Friday 15 January, 9:00am/);
  assert.match(sent[0].text, /isn’t booked yet/);
  assert.match(sent[0].text, /\/care\/journey\/11111111-1111-4111-8111-111111111111#plan/);
});
