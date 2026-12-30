import test from 'node:test';
import assert from 'node:assert/strict';
import { GarageError } from '../../src/domain/garage/vehicles.mjs';
import { CHECKED, SHAPES, popularLooks, shapeOf } from '../../src/domain/garage/popular-cars.ts';
import { collectPictures, createCarimagerySource, createPictureTaker, createSamplePictureHandler, lookOf, monthlyPictures, samplePicturesOn } from '../../src/server/garage/sample-picture.ts';

const id = '00000000-0000-4000-8000-000000000001', URL_ = 'https://api.carimageryapi.com/img/a.webp';
const car = { make: 'Volkswagen', model: 'Tiguan', variant: 'PRIVATE', year: 2018, year_to: 2021, registration: 'SECRET1', registration_state: 'SA', body_style: 'suv', colour: 'grey' };
const COLOURS = ['white', 'grey', 'black', 'silver', 'blue', 'red'], checked = new Set(SHAPES.flatMap(shape => COLOURS.map(colour => `${shape.id} ${colour}`)));
const image = () => new Response(new Uint8Array(200), { headers: { 'Content-Type': 'image/webp' } });
function setup({ vehicle = car, on = true, monthly = 100, answer = { status: 'ready', url: URL_ }, picture = image } = {}) {
  const looks = new Map(), asked = [], key = look => JSON.stringify(look);
  const saved = { read: async look => looks.get(key(look)) ?? null, save: async (look, picture) => { looks.set(key(look), { picture }); }, thisMonth: async () => [...looks.values()].filter(row => row.picture).length, missing: async list => list.filter(look => !looks.has(key(look))) };
  const take = createPictureTaker({ saved, monthly: () => monthly, fetch: async () => picture(), source: async look => { asked.push(look); if (answer instanceof Error) throw answer; return answer; } });
  const handle = createSamplePictureHandler({ enabled: () => on, checked, saved, take, vehicle: async () => { if (vehicle instanceof Error) throw vehicle; return vehicle; } });
  return { handle, asked, looks, take, saved };
}
const outcome = response => [response.status, response.headers.get('x-skycar-picture')];

test('pictures are off until switched on with a key', async () => {
  assert.equal(samplePicturesOn({}), false); assert.equal(samplePicturesOn({ CAR_PICTURES: 'on' }), false); assert.equal(samplePicturesOn({ CAR_PICTURES: 'on', CARIMAGERY_KEY: 'k' }), true);
  const { handle, asked } = setup({ on: false });
  assert.deepEqual(outcome(await handle(id)), [204, 'off']); assert.equal(asked.length, 0);
});

test('a picture needs a checked shape and the car’s own style and colour, and leaves out private details', () => {
  assert.deepEqual(lookOf(car, checked), { make: 'Volkswagen', model: 'Tiguan', year: 2020, colour: 'grey' });
  // No year, years that fit no shape, another style, or a car that isn't on the list: no picture rather than a wrong one.
  for (const other of [{ colour: null }, { colour: 'purple' }, { colour: 'sparkly' }, { colour: 'green' }, { year: null, year_to: null }, { year: 2010, year_to: 2023 }, { year: 2016, year_to: null }, { body_style: 'sedan' }, { body_style: null }, { model: 'Tayron' }, { make: 'Skoda' }]) assert.equal(lookOf({ ...car, ...other }, checked), null, JSON.stringify(other));
  assert.equal(shapeOf({ make: 'Toyota', model: 'Hilux', body_style: 'ute', year: 2015, year_to: 2020 }).id, 'Toyota Hilux ute 2015', 'a plate’s range goes to the shape with most of its years');
  assert.equal(lookOf(car, new Set()), null, 'a picture nobody looked at is never shown');
  for (const id of CHECKED) assert.ok(checked.has(id), id);
});

test('the same look is only asked for once', async () => {
  const { handle, asked } = setup();
  for (let i = 0; i < 2; i++) { const response = await handle(id); assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/webp'); }
  assert.equal(asked.length, 1);
});

test('without a picture the drawing stays', async () => {
  const quiet = console.error, warn = console.warn; console.error = console.warn = () => {};
  try {
    const uncoloured = setup({ vehicle: { ...car, colour: null } });
    assert.deepEqual(outcome(await uncoloured.handle(id)), [204, 'colour']); assert.equal(uncoloured.asked.length, 0);
    const limited = setup({ monthly: 0 });
    assert.deepEqual(outcome(await limited.handle(id)), [204, 'none']); assert.equal(limited.asked.length, 0);
    const making = setup({ answer: { status: 'pending' } });
    assert.deepEqual(outcome(await making.handle(id)), [202, 'pending']); assert.equal(making.looks.size, 0);
    const missing = setup({ answer: { status: 'none' } });
    await missing.handle(id); assert.deepEqual(outcome(await missing.handle(id)), [204, 'none']); assert.equal(missing.asked.length, 1);
    const down = setup({ answer: new Error('down') });
    assert.deepEqual(outcome(await down.handle(id)), [204, 'none']); assert.equal(down.looks.size, 0);
    assert.deepEqual(outcome(await setup({ picture: () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }) }).handle(id)), [204, 'none']);
  } finally { console.error = quiet; console.warn = warn; }
});

test('only the owner gets an answer', async () => {
  const { handle, asked } = setup({ vehicle: new GarageError('NOT_FOUND', 404, 'Vehicle not found.') });
  assert.equal((await handle(id)).status, 404); assert.equal(asked.length, 0);
});

test('Carimagery is only asked for what the car looks like, and its answers are checked', async () => {
  let asked, look = lookOf(car, checked);
  const reply = (status, body) => createCarimagerySource({ key: 'k', fetch: async (url, init) => { asked = { url: new URL(url), init }; return Response.json(body, { status }); } })(look);
  assert.deepEqual(await reply(200, { status: 'ready', image: { url: URL_ } }), { status: 'ready', url: URL_ });
  assert.deepEqual(Object.fromEntries(asked.url.searchParams), { make: 'Volkswagen', model: 'Tiguan', year: '2020', color: 'grey', plate: 'none' });
  look = lookOf({ ...car, make: 'Hyundai', model: 'iLoad', body_style: 'van', year_to: 2020 }, checked); await reply(202, {}); assert.equal(asked.url.searchParams.get('model'), 'H1'); assert.equal(asked.url.searchParams.get('category'), 'van');
  look = lookOf(car, checked);
  assert.equal(asked.init.headers.Authorization, 'Bearer k');
  assert.deepEqual(await reply(202, { status: 'pending' }), { status: 'pending' });
  assert.deepEqual(await reply(422, { error: { code: 'render_failed' } }), { status: 'none' });
  await assert.rejects(reply(200, { status: 'ready', image: { url: 'https://elsewhere.example/a.webp' } }));
  await assert.rejects(reply(402, {}));
});

test('every shape has its own years and picture, whatever the spelling', () => {
  const look = (model, year) => lookOf({ ...car, make: 'MAZDA', model, year, year_to: null }, checked);
  assert.deepEqual(look('CX5', 2018), look('CX-5', 2024)); assert.notDeepEqual(look('CX-5', 2013), look('CX-5', 2018));
  assert.equal(checked.size, SHAPES.length * 6);
  for (const { make, model, style, from, to, id } of SHAPES) {
    assert.ok(from <= to && from > 2000 && to < 2030, id);
    for (const [year, year_to] of [[from, null], [to, null], [from, to]]) assert.equal(shapeOf({ make, model, body_style: style, year, year_to })?.id, id);
  }
  const all = popularLooks.flat(); assert.equal(new Set(all.map(item => JSON.stringify(item))).size, all.length);
});

test('collecting stops at the month allowance and leaves room for customers until the last days', async () => {
  assert.equal(monthlyPictures({}), 100); assert.equal(monthlyPictures({ CAR_PICTURES_MONTHLY: '500' }), 500); assert.equal(monthlyPictures({ CAR_PICTURES_MONTHLY: '-5' }), 100);
  const { take, saved, looks } = setup({ monthly: 30 }), run = now => collectPictures({ take, saved, now: new Date(now) });
  for (let i = 0; i < 10; i++) await run('2027-01-10T00:00:00Z');
  assert.equal(looks.size, 10);
  for (let i = 0; i < 12; i++) await run('2027-01-30T00:00:00Z');
  assert.equal(looks.size, 30); assert.equal(await run('2027-01-30T00:00:00Z'), 0);
});
