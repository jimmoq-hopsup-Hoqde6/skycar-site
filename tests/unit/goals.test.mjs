import test from 'node:test';
import assert from 'node:assert/strict';
import { goalList, readGoalFacts } from '../../src/domain/goals/goals.mjs';
import { sendRewardEmails, renderRewardEmail } from '../../src/server/goals/reward-emails.mjs';
import { checkAddress, customerRewardOn, giftFor, jobPoints, readJobPoints, packOn, readGift, readPack } from '../../src/domain/goals/pack.mjs';
import { createPackHandlers, packFault } from '../../src/server/goals/pack-http.mjs';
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

const address = { name: 'Sam Example', street: '1 Test Street', suburb: 'Adelaide', state: 'SA', postcode: '5000' };
const post = (body, headers = { 'x-skycar-account': 'a' }) => new Request('https://skycar.test/api/v1/technician/goals', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://skycar.test', ...headers }, body: JSON.stringify(body) });

test('the reward is only there while it is switched on, and its bar stays full once earned', async () => {
  assert.equal(packOn({}), false); assert.equal(packOn({ TECHNICIAN_PACK: 'practice' }), false); assert.equal(packOn({ TECHNICIAN_PACK: 'on' }), true);
  const read = async pack => {
    const api = createGoalsHandlers(async () => ({ account: 'a', data: technician, pack }), { logger: { info() {}, error() {}, warn() {} } });
    return (await (await api.technician(new Request('https://skycar.test/api/v1/technician/goals'))).json()).data;
  };
  const pack = { total_cents: 499999, from_cents: 0, target_cents: 500000, earned: false, address: null, sent_at: null, previous_sent_at: null };
  const gift = { percent: 99, earned: false, close: false, address: null, sent_at: null, previous_sent_at: null };
  assert.deepEqual(await read(undefined), technician); assert.deepEqual(await read(pack), { ...technician, pack: gift }, 'no turnover or dollar amount goes to the technician');
  assert.deepEqual(readGift(gift), gift); assert.throws(() => readGift({ ...gift, percent: 101 }));
  assert.deepEqual([0, 324050, 900000].map(total_cents => giftFor({ ...pack, total_cents }).percent), [0, 64, 99]);
  const second = { ...pack, from_cents: 500000, target_cents: 1500000 };
  assert.deepEqual([400000, 500000, 1000000, 1499999].map(total_cents => giftFor({ ...second, total_cents }).percent), [0, 0, 50, 99], 'the second bar starts empty');
  assert.deepEqual([149999, 150000, 200000].map(total_cents => giftFor({ ...pack, target_cents: 200000, close_cents: 150000, total_cents, earned: total_cents >= 200000 }).close), [false, true, false], 'a customer is told when they are close');
  const closed = giftFor({ ...pack, total_cents: 160000, close_cents: 150000, needs_garage: true });
  assert.deepEqual(closed, { ...gift, percent: 0, needs_garage: true }, 'without a Garage nothing says how far the bar is'); assert.deepEqual(readGift(closed), closed);
  const bonus = { car_points: 50, cars_max: 2, cars: 1, friend_points: 250, friends: 0, invite: true };
  assert.deepEqual(readGift(giftFor(readPack({ ...pack, bonus }))).bonus, bonus); assert.equal(giftFor({ ...pack, earned: true, bonus }).bonus, undefined); assert.equal('bonus' in giftFor({ ...pack, bonus, needs_garage: true }), false);
  assert.throws(() => readPack({ ...pack, bonus: { ...bonus, cars: -1 } }));
  const dots = (total_cents, earned = false) => readGift(giftFor(readPack({ ...pack, target_cents: 200000, close_cents: 150000, total_cents, earned, bonus }))).dots;
  assert.deepEqual([0, 24999, 25000, 150000, 199999].map(cents => dots(cents).reached), [0, 0, 1, 6, 7], 'a dot every 250 points'); assert.deepEqual(dots(1200, true), { total: 8, reached: 8 });
  assert.equal(giftFor({ ...pack, close_cents: 1 }).dots, undefined, 'no dots for technicians'); assert.throws(() => readGift({ ...gift, dots: { total: 8, reached: 9 } }));
  const friends_gift = { needed: 5, friends: 2, earned: false, address: null, sent_at: null, invite: true };
  assert.deepEqual(readGift(giftFor(readPack({ ...pack, earned: true, bonus, friends_gift }))).friends_gift, friends_gift, 'it goes on once the bar is full');
  assert.equal('friends_gift' in giftFor({ ...pack, friends_gift, needs_garage: true }), false); assert.throws(() => readPack({ ...pack, friends_gift: { ...friends_gift, friends: null } }));
  assert.equal(customerRewardOn({}), false); assert.equal(customerRewardOn({ CUSTOMER_REWARD: 'on' }), true);
  assert.equal(giftFor({ ...pack, total_cents: 1200, earned: true }).percent, 100, 'a later refund takes nothing back');
});

test('a job gives a point for each whole dollar', () => {
  assert.deepEqual([0, 99, 100, 54399, -5].map(jobPoints), [0, 0, 1, 543, 0]);
  assert.deepEqual(readJobPoints({ bar: 'open', extra_cents: 0, total_cents: 9 }), { bar: 'open', extra_cents: 0 });
  for (const wrong of [undefined, null, { bar: 'x', extra_cents: 0 }, { bar: 'open' }]) assert.equal(readJobPoints(wrong), null);
});

test('technicians are told about a surprise gift, without a word about turnover', async () => {
  assert.match(renderRewardEmail('https://skycar.test').text, /What’s inside is a surprise/); assert.doesNotMatch(JSON.stringify(renderRewardEmail('https://skycar.test')), /turnover|\$\d/i);
  assert.match(renderRewardEmail('https://skycar.test').text, /https:\/\/skycar\.test\/technician\/goals/);
  const calls = [], mails = [], warn = console.warn; console.warn = () => {};
  const db = { rpc: async (name, args) => { calls.push([name, args]); return { data: name === 'technician_packs_to_tell' ? [{ expert_id: 'one', gift: 1, email: 'one@skycar.test' }, { expert_id: 'two', gift: 2, email: 'two@skycar.test' }] : null, error: null }; } };
  const send = async mail => { mails.push(mail); return { outcome: mail.to.startsWith('one') ? 'sent' : 'retry' }; };
  assert.deepEqual(await sendRewardEmails({ db, send, baseUrl: 'https://skycar.test', limit: 5 }), { claimed: 2, sent: 1 }); console.warn = warn;
  assert.deepEqual(mails.map(mail => mail.idempotencyKey), ['skycar-reward-one-1', 'skycar-reward-two-2']);
  assert.deepEqual(calls, [['technician_packs_to_tell', { p_limit: 5 }], ['technician_pack_told', { p_expert: 'one', p_gift: 1 }]], 'a failed one is tried again');
});

test('a postal address is checked, and nobody can ask while the pack is switched off', async () => {
  assert.deepEqual(checkAddress({ ...address, street: '  1   Test Street ' }).address, address);
  assert.deepEqual(Object.keys(checkAddress({ state: 'Bavaria', postcode: '50' }).errors), ['name', 'street', 'suburb', 'state', 'postcode']);
  const saved = [], logger = { info() {}, error() {}, warn() {} };
  let on = true;
  const api = createPackHandlers({ on: () => on, ask: async (...args) => { saved.push(args); }, list: async () => { throw packFault('FORBIDDEN'); }, sent: async () => { throw packFault('ADDRESS_CHANGED'); } }, { logger });
  assert.equal((await api.ask(post(address))).status, 200); assert.deepEqual(saved, [['a', address, 1]]); assert.equal((await api.ask(post({ ...address, gift: 2 }))).status, 400, 'there is only one to choose');
  assert.equal((await api.ask(post({ ...address, postcode: '50' }))).status, 400);
  assert.equal((await api.ask(post({ ...address, extra: 1 }))).status, 400);
  assert.equal((await api.ask(post(address, {}))).status, 400);
  on = false; assert.equal((await api.ask(post(address))).status, 400);
  assert.equal(saved.length, 1);
  assert.equal((await api.list(new Request('https://skycar.test/x'))).status, 403);
  assert.equal((await api.sent(post({ person_id: '11111111-1111-4111-8111-111111111111', asked_at: '2027-01-01T00:00:00Z' }))).status, 409);
});
