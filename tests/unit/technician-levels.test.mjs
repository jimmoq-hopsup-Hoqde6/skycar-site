import assert from 'node:assert/strict';
import test from 'node:test';
import { barFill, levelLabel, levelPerks, levelsOn, livePerks, readOwnLevel, stillNeeded } from '../../src/domain/technician/levels.mjs';
import { createLevelsHandler, levelsFault } from '../../src/server/technician/levels-http.mjs';

const needs = [{ jobs: 10, ratings: 3, average: 4.5 }, { jobs: 50, ratings: 5, average: 4.8 }], off = { rush: false, instant: false };
const own = (level, jobs, ratings, average, perks = off) => ({ level, jobs, ratings, average, needs, perks });

test('levels are off unless the setting says on', () => {
  assert.equal(levelsOn({}), false); assert.equal(levelsOn({ TECHNICIAN_LEVELS: 'true' }), false); assert.equal(levelsOn({ TECHNICIAN_LEVELS: 'on' }), true);
});

test('a perk that is switched off is never promised', () => {
  assert.deepEqual(livePerks({}, false), off);
  assert.equal(livePerks({ INSTANT_PAYOUTS: 'practice', STRIPE_SECRET_KEY: 'sk_live_x' }, false).instant, false);
  assert.equal(livePerks({ INSTANT_PAYOUTS: 'practice', STRIPE_SECRET_KEY: 'sk_test_x' }, false).instant, true);
  assert.equal(livePerks({ INSTANT_PAYOUTS: 'on' }, true).instant, true);
  assert.ok(!levelPerks(off).flat().some(perk => /24-hour|payout/.test(perk)));
  assert.ok(levelPerks({ rush: true, instant: true })[2].includes('One free instant payout a week'));
});

test('what is left is said in words', () => {
  assert.deepEqual(stillNeeded(own(1, 0, 0, null)), ['10 more finished jobs', '3 more customer ratings', 'an average of 4.5 stars']);
  assert.deepEqual(stillNeeded(own(2, 49, 5, 4.7)), ['1 more finished job', 'an average of 4.8 stars (yours is 4.7)']);
  assert.deepEqual(stillNeeded(own(3, 60, 9, 4.9)), []);
});

test('the bar starts ahead, grows with jobs and only fills up to a level once it is reached', () => {
  assert.equal(barFill(own(1, 0, 0, null)), 12);
  assert.ok(barFill(own(1, 6, 2, 5)) > barFill(own(1, 3, 2, 5)));
  assert.ok(barFill(own(1, 40, 2, 4)) < 56, 'jobs alone are not the next level');
  assert.equal(barFill(own(2, 10, 3, 4.8)), 56); assert.ok(barFill(own(2, 80, 9, 4.6)) < 100); assert.equal(barFill(own(3, 50, 5, 4.8)), 100);
});

test('a customer sees nothing at the first level', () => {
  assert.deepEqual([undefined, 1, 2, 3].map(levelLabel), [null, null, 'Pro technician', 'Top technician']);
});

test('the answer is checked, private to the account and never half shown', async () => {
  const get = read => createLevelsHandler(read)(new Request('https://skycar.test/api/v1/technician/level'));
  const good = await get(async () => ({ account: 'me', data: own(2, 12, 4, 4.9) }));
  assert.equal(good.status, 200); assert.equal(good.headers.get('X-Skycar-Account'), 'me'); assert.equal((await good.json()).data.level, 2);
  assert.equal((await get(async () => ({ account: 'me', data: own(4, 1, 1, 5) }))).status, 503);
  assert.equal((await get(async () => { throw levelsFault('NOT_FOUND'); })).status, 404);
  for (const bad of [null, {}, own(1, -1, 0, null), own(1, 1, 1, 6), { ...own(1, 1, 1, 5), needs: [needs[0]] }, { ...own(1, 1, 1, 5), perks: {} }]) assert.throws(() => readOwnLevel(bad));
});
