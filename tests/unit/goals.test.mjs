import test from 'node:test';
import assert from 'node:assert/strict';
import { goalList, readGoalFacts } from '../../src/domain/goals/goals.mjs';
import { createGoalsHandlers, goalsFault } from '../../src/server/goals/goals-http.mjs';

const customer = { cars: 0, jobs: 0, services: 0, ratings: 0, saved: 0 }, technician = { photo: 0, hours: 0, jobs: 0, ratings: 0 };
const unlocked = (side, facts) => goalList(side, facts).goals.filter(goal => goal.unlocked).map(goal => goal.id);

test('a new customer and a new technician see the whole list, locked', () => {
  for (const [side, facts, total] of [['customer', customer, 6], ['technician', technician, 7]]) {
    const list = goalList(side, facts);
    assert.equal(list.unlocked, 0); assert.equal(list.goals.length, total); assert.equal(list.next.id, list.goals[0].id);
  }
});

test('goals unlock at their number and not before', () => {
  assert.deepEqual(unlocked('customer', { cars: 2, jobs: 4, services: 1, ratings: 0, saved: 1 }), ['first-car', 'first-job', 'my-technician']);
  assert.equal(goalList('customer', { cars: 2, jobs: 4, services: 1, ratings: 0, saved: 1 }).next.id, 'first-rating');
  assert.deepEqual(unlocked('technician', { photo: 1, hours: 5, jobs: 49, ratings: 3 }), ['photo', 'hours', 'first-job', 'first-rating', 'jobs-10']);
  const all = goalList('technician', { photo: 1, hours: 5, jobs: 140, ratings: 3 });
  assert.equal(all.next, null); assert.equal(all.goals.at(-1).done, 100, 'never more than the target');
});

test('nothing on the lists promises money or asks for good ratings', () => {
  for (const [side, facts] of [['customer', customer], ['technician', technician]])
    for (const goal of goalList(side, facts).goals) assert.doesNotMatch(JSON.stringify(goal), /\$|%|prize|discount|voucher|five.star|5.star/i);
});

test('the answer carries only whole numbers for the right side', async () => {
  assert.throws(() => readGoalFacts('customer', { ...customer, jobs: null }));
  assert.throws(() => readGoalFacts('technician', customer));
  const api = createGoalsHandlers(async side => { if (side === 'technician') throw goalsFault('FORBIDDEN'); return { account: 'a', data: { ...customer, email: 'private' } }; }, { logger: () => {} });
  const ok = await api.customer(new Request('https://skycar.test/api/v1/garage/goals'));
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('X-Skycar-Account'), 'a'); assert.deepEqual((await ok.json()).data, customer);
  assert.equal((await api.technician(new Request('https://skycar.test/api/v1/technician/goals'))).status, 403);
});
