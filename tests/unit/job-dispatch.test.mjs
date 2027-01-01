import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchJobs } from '../../src/server/care/job-dispatch.mjs';
import { orderQuotes } from '../../src/domain/care/quote-order.mjs';
import { jobNeeds } from '../../src/domain/care/job-types.mjs';
import { createJobTypesHandlers } from '../../src/server/technician/job-types-http.mjs';
import { createTravelHandlers } from '../../src/server/technician/travel-http.mjs';
import { aboutKm, locationDue, reachOf, readKm, readTravel } from '../../src/domain/technician/travel.mjs';
import { readFileSync } from 'node:fs';
import { readPhotoGroups, photoSlots, groupsFromManifest } from '../../src/domain/quoting/repair-photos.ts';

function fakeDb({ due = [], broken = [] } = {}) {
  const ran = [];
  return { ran, rpc: async (name, args) => {
    if (name === 'care_due_job_dispatches') return due instanceof Error ? { data: null, error: due } : { data: due, error: null };
    ran.push(args.p_id);
    return broken.includes(args.p_id) ? { data: null, error: { code: '42883' } } : { data: { status: 'sent', asked: 4, added: 4 }, error: null };
  } };
}

test('a new job is sent first, then any still waiting, each once', async () => {
  const db = fakeDb({ due: ['old', 'new'] });
  assert.deepEqual(await dispatchJobs({ db, id: 'new' }), { ran: 2, invited: 8, failed: 0 });
  assert.deepEqual(db.ran, ['new', 'old']);
});

test('a failure never throws and never stops the other jobs', async t => {
  t.mock.method(console, 'error', () => {});
  const db = fakeDb({ due: ['bad', 'good'], broken: ['bad'] });
  assert.deepEqual(await dispatchJobs({ db }), { ran: 1, invited: 4, failed: 1 });
  assert.equal((await dispatchJobs({ db: fakeDb({ due: new Error('missing') }), id: 'x' })).ran, 1);
});

test('four repairs retain their eight photo slots in order', () => {
  const groups = ['left-front-door','left-rear-door','front-whole','rear-whole'].map(panel => ({panel,views:['wide','close']}));
  const slots = photoSlots(readPhotoGroups(groups, 8));
  assert.deepEqual(slots.map(p => p.slot), [1,2,3,4,5,6,7,8]);
  assert.deepEqual(groupsFromManifest(slots.map(repair => ({repair}))), groups);
  assert.throws(() => readPhotoGroups(groups, 7));
  assert.throws(() => readPhotoGroups([{panel:'rear-whole',views:['close','wide']}], 2));
  // One clear photo of a panel is enough, whichever view it is.
  for (const views of [['wide'],['close'],['wide','angle'],['wide','close','angle']]) assert.deepEqual(readPhotoGroups([{panel:'boot',views}], views.length), [{panel:'boot',views}]);
  for (const views of [[],['wide','wide'],['side']]) assert.throws(() => readPhotoGroups([{panel:'boot',views}], views.length));
});

test('what the damage needs decides who is asked', async () => {
  const area = (damage, ...parts) => ({ damage, parts });
  assert.deepEqual(jobNeeds([area('dent', 'bonnet')]), ['pdr']);
  assert.deepEqual(jobNeeds([area('scratch', 'bonnet'), area('scratch', 'roof')]), ['paint'], 'a scratch needs paint on every panel');
  assert.deepEqual(jobNeeds([area('scratch', 'front-whole'), area('scratch', 'left-guard')]), ['paint']);
  assert.deepEqual(jobNeeds([area('unsure', 'left-front-door')]), ['dent']);
  assert.deepEqual(jobNeeds([area('dent', 'roof'), area('scratch', 'left-front-rim'), area('scratch', 'boot')]), ['paint', 'pdr', 'wheels']);
  const calls = [];
  await dispatchJobs({ db: { rpc: async (name, args) => { calls.push([name, args]); return { data: name === 'care_due_job_dispatches' ? [] : { added: 0 }, error: null }; } }, id: 'x', needs: ['pdr'] });
  assert.deepEqual(calls[0], ['care_dispatch_job', { p_id: 'x', p_needs: ['pdr'] }]);
});

test('the best-rated technicians nearby come first, new ones get a fair place, and no quote is dropped', () => {
  const quote = (id, average, count, km, total_price_cents = 50000) => ({ id, total_price_cents, ...(km === undefined ? {} : { distance_km: km }), technician: { rating_average: average, rating_count: count } });
  const order = (...quotes) => orderQuotes(quotes).map(item => item.id).join(' ');
  assert.equal(order(quote('poor', 3.9, 20, 5), quote('new', null, 0, 5), quote('best', 4.9, 20, 5)), 'best new poor');
  assert.equal(order(quote('one-lucky-five', 5, 1, 5), quote('proven', 4.9, 40, 5)), 'proven one-lucky-five');
  assert.equal(order(quote('far', 4.8, 20, 45), quote('near', 4.7, 20, 5)), 'near far');
  assert.equal(order(quote('far-but-much-better', 4.9, 40, 25), quote('near', 4.2, 40, 5)), 'far-but-much-better near');
  assert.equal(order(quote('dearer', null, 0, 5, 60000), quote('cheaper', null, 0, 5)), 'cheaper dearer', 'the lower price breaks a tie');
  assert.equal(order(quote('b', 4.8, 9, 10), quote('unknown', 4.8, 9), quote('a', 4.8, 9, 30)), 'b unknown a');
  const given = [{ id: 1, total_price_cents: 2 }, { id: 2, total_price_cents: 1 }];
  assert.deepEqual(orderQuotes(given).map(item => item.id), [2, 1]);
  assert.deepEqual(given.map(item => item.id), [1, 2]);
});

test('a technician saves only known job types, from Skycar', async () => {
  const saved = [], account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const handlers = createJobTypesHandlers({
    read: async () => ({ account, data: { services: ['repair'], job_types: null } }),
    save: async (types, who) => { saved.push([types, who]); return { account, data: { services: ['repair'], job_types: types } }; },
  }, { logger: { info() {}, error() {} }, origin: { appOrigin: 'https://skycar.test', environment: 'staging' } });
  const put = (body, headers = {}) => handlers.save(new Request('https://skycar.test/api/v1/technician/job-types', { method: 'PUT', body: JSON.stringify(body),
    headers: { origin: 'https://skycar.test', 'content-type': 'application/json', 'x-skycar-account': account, ...headers } }));
  assert.equal((await put({ job_types: ['paint'] })).status, 200);
  assert.equal((await put({ job_types: ['paint'] }, { origin: 'https://elsewhere.test' })).status, 403);
  for (const bad of [{ job_types: [] }, { job_types: ['welding'] }, { job_types: ['paint', 'paint'] }, { job_types: ['paint'], extra: 1 }, null]) assert.equal((await put(bad)).status, 400);
  assert.deepEqual(saved, [[['paint'], account]]);
  const read = await handlers.read(new Request('https://skycar.test/api/v1/technician/job-types'));
  assert.equal(read.headers.get('x-skycar-account'), account);
  assert.equal((await read.json()).data.job_types, null);
});

test('a technician saves a starting postcode and a distance, from Skycar', async () => {
  const saved = [], account = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const extra = { distances: [2.1, 30, null], sharing: false, located_at: null };
  const handlers = createTravelHandlers({
    read: async () => ({ account, data: { base_postcode: null, travel_km: null, postcodes: 3, in_reach: 3, ...extra } }),
    save: async (travel, who) => { saved.push([travel, who]); return { account, data: { base_postcode: '5000', travel_km: 25, postcodes: 3, in_reach: 1, ...extra } }; },
  }, { logger: { info() {}, error() {} }, origin: { appOrigin: 'https://skycar.test', environment: 'staging' } });
  const put = (body, headers = {}) => handlers.save(new Request('https://skycar.test/api/v1/technician/travel', { method: 'PUT', body: JSON.stringify(body),
    headers: { origin: 'https://skycar.test', 'content-type': 'application/json', 'x-skycar-account': account, ...headers } }));
  const good = { base_postcode: '5000', travel_km: 25 };
  assert.equal((await put(good)).status, 200);
  assert.equal((await put(good, { origin: 'https://elsewhere.test' })).status, 403);
  for (const bad of [{ ...good, travel_km: 4 }, { ...good, travel_km: 101 }, { ...good, travel_km: 12.5 }, { ...good, base_postcode: '500' }, { base_postcode: '5000' }, { ...good, extra: 1 }, null]) assert.equal((await put(bad)).status, 400);
  for (const location of [{ lat: -34.9, lng: 138.6 }, null]) assert.equal((await put({ location })).status, 200);
  for (const location of [{ lat: 91, lng: 0 }, { lat: '-34.9', lng: 138.6 }, { lat: -34.9 }, { lat: -34.9, lng: 138.6, name: 'x' }, undefined]) assert.equal((await put({ location })).status, 400);
  assert.deepEqual(saved, [good, { location: { lat: -34.9, lng: 138.6 } }, { location: null }].map(change => [change, account]));
  assert.equal((await (await handlers.read(new Request('https://skycar.test/api/v1/technician/travel'))).json()).data.base_postcode, null);
  for (const bad of [{ base_postcode: '5000', travel_km: null, postcodes: 3, in_reach: 1, ...extra }, { ...good, postcodes: 3, in_reach: 4, ...extra }, { ...good, postcodes: 3, in_reach: 1, ...extra, distances: [1] }, { ...good, postcodes: 3, in_reach: 1, ...extra, located_at: '2026-12-26T00:00:00Z' }]) assert.throws(() => readTravel(bad));
});

test('the slider shows its reach, and a shared location is renewed after ten minutes', () => {
  const saved = { distances: [2.1, 30, null] };
  assert.deepEqual([5, 25, 30].map(km => reachOf(saved, km)), [2, 2, 3]);
  const now = Date.parse('2026-12-26T01:00:00Z');
  assert.equal(locationDue({ sharing: true, located_at: '2026-12-26T00:55:00Z' }, now), false);
  assert.equal(locationDue({ sharing: true, located_at: '2026-12-26T00:45:00Z' }, now), true);
  assert.equal(locationDue({ sharing: true, located_at: null }, now), true);
  assert.equal(locationDue({ sharing: false, located_at: null }, now), false);
});

test('distances are worded roughly, and anything odd is left out', () => {
  assert.deepEqual([0, 1.9, 2, 11.6].map(aboutKm), ['Less than 2 km', 'Less than 2 km', 'About 2 km', 'About 12 km']);
  assert.deepEqual([0, 12.4, -1, '12', null, NaN, 5000].map(readKm), [0, 12.4, undefined, undefined, undefined, undefined, undefined]);
});

test('every covered postcode has the same location for distance as for weather', () => {
  const { areas } = JSON.parse(readFileSync('src/server/weather/postcode-areas.json', 'utf8'));
  const script = readFileSync('supabase/migrations/20270124090000_care_technician_distance.sql', 'utf8');
  const points = Object.fromEntries([...script.matchAll(/\('(\d{4})',(-?[\d.]+),(-?[\d.]+)\)/g)].map(([, code, lat, lng]) => [code, [Number(lat), Number(lng)]]));
  assert.deepEqual(points, areas);
});
