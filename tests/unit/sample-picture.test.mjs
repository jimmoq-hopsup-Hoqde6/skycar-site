import test from 'node:test';
import assert from 'node:assert/strict';
import { GarageError } from '../../src/domain/garage/vehicles.mjs';
import { SHAPES, asksCab, cabOf, shapeOf, withCab } from '../../src/domain/garage/popular-cars.ts';
import { collectPictures, createLibrary, createSamplePictureHandler, looksOf, samplePictures } from '../../src/server/garage/sample-picture.ts';

const id = '00000000-0000-4000-8000-000000000001', PICTURE = { bytes: new ArrayBuffer(200), type: 'image/webp' };
const car = { make: 'Volkswagen', model: 'Tiguan', variant: 'PRIVATE', year: 2018, year_to: 2021, registration: 'SECRET1', registration_state: 'SA', body_style: 'suv', colour: 'grey' };
const hilux = { ...car, make: 'Toyota', model: 'Hilux', body_style: 'ute', variant: 'SR5 double cab', year: 2016 };
const looks = (vehicle, mode = 'on') => looksOf(vehicle, mode).map(({ look }) => look);
function setup({ vehicle = car, mode = 'on', saved = ['volkswagen tiguan suv 2017 white'] } = {}) {
  const asked = [];
  const handle = createSamplePictureHandler({ mode: () => mode, library: { read: async look => { asked.push(look); if (saved instanceof Error) throw saved; return saved.includes(look) ? PICTURE : null; } }, vehicle: async () => { if (vehicle instanceof Error) throw vehicle; return vehicle; } });
  return { handle, asked };
}
const outcome = response => [response.status, response.headers.get('x-skycar-picture')];

test('pictures are off until switched on', async () => {
  assert.deepEqual([{}, { CAR_PICTURES: 'yes' }, { CAR_PICTURES: 'on' }, { CAR_PICTURES: 'same-colour' }].map(samplePictures), ['off', 'off', 'on', 'same-colour']);
  const { handle, asked } = setup({ mode: 'off' });
  assert.deepEqual(outcome(await handle(id)), [204, 'off']); assert.equal(asked.length, 0);
});

test('the car’s own colour comes first, and white is said to be white', async () => {
  const own = await setup({ saved: ['volkswagen tiguan suv 2017 white', 'volkswagen tiguan suv 2017 grey'] }).handle(id);
  assert.equal(own.status, 200); assert.equal(own.headers.get('x-skycar-shown-in'), null); assert.equal(own.headers.get('content-type'), 'image/webp');
  const white = await setup().handle(id);
  assert.equal(white.status, 200); assert.equal(white.headers.get('x-skycar-shown-in'), 'white');
  assert.equal((await setup({ vehicle: { ...car, colour: 'white' } }).handle(id)).headers.get('x-skycar-shown-in'), null, 'a white car is simply white');
  assert.equal((await setup({ vehicle: { ...car, colour: null } }).handle(id)).headers.get('x-skycar-shown-in'), 'white');
  assert.deepEqual(outcome(await setup({ mode: 'same-colour' }).handle(id)), [204, 'none'], 'the coloured drawing can be kept instead');
});

test('no picture rather than another model, style, shape or cab', () => {
  assert.deepEqual(looks(car), ['volkswagen tiguan suv 2017 grey', 'volkswagen tiguan suv 2017 white']);
  for (const other of [{ year: null, year_to: null }, { year: 2005, year_to: 2030 }, { year: 2016, year_to: null }, { body_style: 'sedan' }, { body_style: null }, { model: 'Tayron' }, { make: 'Skoda' }]) assert.deepEqual(looks({ ...car, ...other }), [], JSON.stringify(other));
  assert.equal(shapeOf({ ...hilux, year: 2015, year_to: 2020 }).id, 'Toyota Hilux ute 2015', 'a plate’s range goes to the shape with most of its years');
  assert.equal(looks(hilux).length, 2);
  for (const variant of [null, 'SR5', 'Single cab', 'Extra cab', 'Workmate single cab']) assert.deepEqual(looks({ ...hilux, variant }), [], String(variant));
  assert.equal(looks({ ...hilux, make: 'Ford', model: 'Falcon', variant: null, year: 2010, year_to: null }).length, 2, 'only ever sold with one cab');
});

test('a ute’s cab is kept in its variant', () => {
  assert.ok(asksCab(hilux)); assert.ok(!asksCab({ ...hilux, make: 'Holden', model: 'Ute' })); assert.ok(!asksCab(car)); assert.ok(!asksCab({ ...hilux, model: 'Unknown' }));
  assert.deepEqual(['SR5 Dual Cab', 'crew-cab', 'Space cab', 'single cab', 'SR5', null].map(cabOf), ['Double cab', 'Double cab', 'Extra cab', 'Single cab', null, null]);
  assert.equal(withCab('SR5 dual cab 4x4', 'Single cab'), 'SR5 4x4 Single cab'); assert.equal(withCab('', 'Double cab'), 'Double cab'); assert.equal(withCab('Double cab', ''), '');
});

test('without a saved picture the drawing stays, and only the owner gets an answer', async () => {
  const quiet = console.error, logged = []; console.error = line => logged.push(line);
  try {
    assert.deepEqual(outcome(await setup({ saved: [] }).handle(id)), [204, 'none']);
    assert.deepEqual(outcome(await setup({ saved: [], vehicle: { ...car, colour: null } }).handle(id)), [204, 'colour']);
    assert.deepEqual(outcome(await setup({ saved: new Error('SECRET1') }).handle(id)), [204, 'none']);
    assert.deepEqual(logged, [JSON.stringify({ event: 'car_picture_failure' })]);
  } finally { console.error = quiet; }
  const { handle, asked } = setup({ vehicle: new GarageError('NOT_FOUND', 404, 'Vehicle not found.') });
  assert.equal((await handle(id)).status, 404); assert.equal(asked.length, 0);
});

test('every shape is found by its own years, whatever the spelling', () => {
  const at = (make, model, year, body_style = 'suv') => shapeOf({ make, model, body_style, year })?.id;
  assert.equal(at('MAZDA', 'CX5', 2018), 'Mazda CX-5 suv 2017'); assert.equal(at('Mazda', 'Mazda3', 2015, 'hatch'), 'Mazda 3 hatch 2014');
  assert.equal(at('Haval', 'Jolion', 2022), 'GWM Haval Jolion suv 2021'); assert.equal(at('GWM', 'Haval Jolion', 2022), 'GWM Haval Jolion suv 2021');
  assert.equal(at('Toyota', 'Landcruiser Prado', 2015), 'Toyota Prado suv 2010'); assert.equal(at('Toyota', 'Land Cruiser', 2015), 'Toyota LandCruiser suv 2008');
  assert.equal(at('Citroën', 'C4', 2008, 'hatch'), 'Citroen C4 hatch 2005'); assert.equal(at('MG', '3', 2020, 'hatch'), 'MG MG3 hatch 2018');
  assert.equal(new Set(SHAPES.map(shape => shape.id.toLowerCase())).size, SHAPES.length); assert.equal(SHAPES.length, 705);
  for (const { make, model, style, from, to, id } of SHAPES) {
    assert.ok(from <= to && from > 1990 && to < 2030, id);
    for (const [year, year_to] of [[from, null], [to, null], [from, to]]) assert.equal(shapeOf({ make, model, body_style: style, year, year_to })?.id, id);
  }
});

test('checked pictures are copied into Skycar’s storage, and a broken one doesn’t stop the rest', async () => {
  const quiet = console.error, logged = []; console.error = line => logged.push(line);
  try {
    const rows = [['a', 'https://api.carimageryapi.com/img/a.webp'], ['b', 'https://elsewhere.example/b.webp'], ['c', 'https://api.carimageryapi.com/img/page.webp'], ['d', 'https://api.carimageryapi.com/img/d.webp']].map(([look, address]) => ({ look, address }));
    const saved = [], later = [], fetched = [];
    const library = { waiting: async count => rows.slice(0, count), save: async (look, picture) => { saved.push([look, picture.type, picture.bytes.byteLength]); }, later: async look => { later.push(look); } };
    const added = await collectPictures({ library, fetch: async (url, init) => { fetched.push(url.href); assert.equal(init.headers, undefined, 'nothing about Skycar or its customers is sent'); return url.pathname.includes('page') ? new Response('<html>', { headers: { 'Content-Type': 'text/html' } }) : new Response(new Uint8Array(200), { headers: { 'Content-Type': 'image/webp' } }); } });
    assert.equal(added, 2); assert.deepEqual(saved.sort(), [['a', 'image/webp', 200], ['d', 'image/webp', 200]]); assert.deepEqual(later.sort(), ['b', 'c']); assert.equal(fetched.length, 3);
    assert.deepEqual(logged, [JSON.stringify({ event: 'car_picture_collect_failure', failed: 2 })]);
    assert.equal(await collectPictures({ library: { ...library, waiting: async () => [] }, fetch: () => assert.fail('nothing to fetch') }), 0);
  } finally { console.error = quiet; }
});

test('a picture is read back from the place it was saved', async () => {
  const files = new Map(), rows = new Map([['x', { look: 'x', mime_type: null }]]);
  const query = { select: () => query, eq: (_, look) => { query.look = look; return query; }, maybeSingle: async () => ({ data: rows.get(query.look) ?? null }), update: change => ({ eq: async (_, look) => { Object.assign(rows.get(look), change); return {}; } }) };
  const library = createLibrary(() => ({ from: () => query, storage: { from: bucket => ({ upload: async (path, bytes) => { files.set(bucket + path, new Blob([bytes])); return {}; }, download: async path => ({ data: files.get(bucket + path) }) }) } }));
  assert.equal(await library.read('x'), null); assert.equal(await library.read('unknown'), null);
  await library.save('x', PICTURE);
  const back = await library.read('x'); assert.equal(back.type, 'image/webp'); assert.equal(back.bytes.byteLength, 200);
});
