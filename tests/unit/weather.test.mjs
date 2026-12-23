import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bookingForecast, rainOutlook, readBookingForecast, readRainOutlook } from '../../src/domain/weather/forecast.ts';
import { createMetForecast, knownPostcode, practiceForecast, readMetForecast, weatherMode } from '../../src/server/weather/met.ts';
import { areaForecasts } from '../../src/server/weather/area-forecasts.ts';
import { sendRainAlerts } from '../../src/server/weather/rain-alerts.ts';
import { readTechnicianDetail, readTechnicianInbox } from '../../src/domain/technician/inbox.mjs';

const HOUR = 3_600_000, now = Date.parse('2027-01-04T00:00:00Z');
const at = hours => new Date(now + hours * HOUR).toISOString();
const period = (hours, chance, mm = 0) => ({ from: at(hours), hours: 6, chance, mm });
const area = (periods, checked = 0) => ({ source: 'met', checked_at: at(checked), periods });

test('rain is judged only from the periods around the appointment', () => {
  const forecast = area([period(0, 90, 9), period(6, 5), period(12, 70, 4), period(18, 95, 9)]);
  assert.deepEqual(bookingForecast(forecast, at(13), at(15), now), { status: 'ready', rain: 'likely', chance: 70, mm: 4, source: 'met', checked_at: at(0) });
  assert.equal(bookingForecast(forecast, at(6), at(12), now).rain, 'unlikely', 'touching periods do not count');
  assert.equal(bookingForecast(forecast, at(10), at(14), now).chance, 70, 'the wetter of two periods counts');
  for (const [chance, rain] of [[60, 'likely'], [59, 'possible'], [30, 'possible'], [29, 'unlikely'], [0, 'unlikely']]) {
    assert.equal(bookingForecast(area([period(0, chance)]), at(1), at(2), now).rain, rain, String(chance));
  }
});

test('without a chance the amount of rain decides, and no percentage is made up', () => {
  for (const [mm, rain] of [[1, 'likely'], [0.9, 'possible'], [0.2, 'possible'], [0.1, 'unlikely']]) {
    const result = bookingForecast(area([period(0, null, mm)]), at(1), at(2), now);
    assert.deepEqual([result.rain, result.chance], [rain, null], String(mm));
  }
});

test('bookings too far ahead say when the forecast comes; old, missing and finished ones show nothing wrong', () => {
  const forecast = area([period(0, 90)]);
  assert.deepEqual(bookingForecast(forecast, at(24 * 20), at(24 * 20 + 2), now), { status: 'later', from: at(24 * 11) });
  assert.equal(bookingForecast(null, at(24 * 20), at(24 * 20 + 2), now).status, 'later');
  assert.equal(bookingForecast(area([period(0, 90)], -25), at(1), at(2), now).status, 'unavailable');
  assert.equal(bookingForecast(null, at(1), at(2), now).status, 'unavailable');
  assert.equal(bookingForecast(forecast, at(48), at(50), now).status, 'unavailable', 'not covered by the forecast');
  assert.equal(bookingForecast(forecast, at(-3), at(-1), now), null);
});

test('the outlook covers Adelaide working hours only', () => {
  // 4 January 00:00 UTC is 10:30 am in Adelaide. 12:00 UTC is 10:30 pm, outside working hours.
  assert.deepEqual(rainOutlook(area([period(0, 10), period(12, 99, 9), period(24, 40), period(48, 80)]), now),
    { source: 'met', until: '2027-01-06', days: [{ date: '2027-01-05', rain: 'possible', chance: 40 }, { date: '2027-01-06', rain: 'likely', chance: 80 }] });
  assert.equal(rainOutlook(null, now), null);
});

test('anything unexpected about the weather is dropped, not shown', () => {
  const good = bookingForecast(area([period(0, 90, 2)]), at(1), at(2), now);
  assert.deepEqual(readBookingForecast(good), good);
  for (const bad of [undefined, null, 'rain', {}, { ...good, rain: 'storm' }, { ...good, chance: 101 }, { ...good, mm: -1 }, { ...good, source: 'x' }, { status: 'later', from: 'soon' }]) assert.equal(readBookingForecast(bad), null);
  const outlook = rainOutlook(area([period(0, 90)]), now);
  assert.deepEqual(readRainOutlook(outlook), outlook);
  assert.equal(readRainOutlook({ ...outlook, days: [{ date: 'x', rain: 'likely', chance: 1 }] }), null);
});

test('off by default; practice never runs in production; real forecasts need a public contact', () => {
  assert.equal(weatherMode({}), 'off');
  assert.equal(weatherMode({ WEATHER_FORECAST: 'practice', SKYCAR_ENV: 'staging' }), 'practice');
  assert.equal(weatherMode({ WEATHER_FORECAST: 'practice', SKYCAR_ENV: 'production' }), 'off');
  assert.equal(weatherMode({ WEATHER_FORECAST: 'on' }), 'off');
  assert.equal(weatherMode({ WEATHER_FORECAST: 'on', WEATHER_FORECAST_CONTACT: 'bad contact' }), 'off');
  assert.equal(weatherMode({ WEATHER_FORECAST: 'on', WEATHER_FORECAST_CONTACT: 'https://example.com' }), 'on');
  const rains = [24, 48, 72].map(hours => bookingForecast(practiceForecast(now), at(hours), at(hours + 2), now));
  assert.deepEqual(rains.map(item => item.rain).sort(), ['likely', 'possible', 'unlikely']);
  assert.ok(rains.every(item => item.source === 'practice'));
});

test('every covered postcode has a location near Adelaide', () => {
  const { candidates } = JSON.parse(readFileSync('src/server/care/coverage-areas.json', 'utf8'));
  const { areas } = JSON.parse(readFileSync('src/server/weather/postcode-areas.json', 'utf8'));
  assert.deepEqual(Object.keys(areas).sort(), candidates.filter(item => item.included).map(item => item.postcode).sort());
  for (const [lat, lon] of Object.values(areas)) assert.ok(lat > -36 && lat < -34 && lon > 138 && lon < 140);
  assert.equal(knownPostcode('toString'), false);
});

const entry = (hours, details, extra = {}) => ({ time: at(hours), data: { instant: { details: {} }, ...(details ? { next_6_hours: { details } } : {}), ...extra } });

test('MET Norway answers are read as six-hour blocks, with or without a chance of rain', async () => {
  const body = { properties: { timeseries: [entry(1, { precipitation_amount: 0.3 }), entry(2, { precipitation_amount: 9 }), entry(6, { precipitation_amount: 2.5, probability_of_precipitation: 71.6 }), entry(12, { precipitation_amount: 0 }), entry(18, null)] } };
  assert.deepEqual(readMetForecast(body), [period(1, null, 0.3), period(6, 72, 2.5), period(12, null, 0)]);
  for (const bad of [null, {}, { properties: { timeseries: [] } }, { properties: { timeseries: [null] } }]) assert.throws(() => readMetForecast(bad), /Unsupported/);

  const calls = [];
  const fetchForecast = createMetForecast({ contact: 'https://example.com', fetch: async (url, init) => { calls.push({ url, init }); return Response.json(body); } });
  assert.equal((await fetchForecast('5000')).length, 3);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, 'https://api.met.no');
  assert.deepEqual([...url.searchParams.keys()], ['lat', 'lon'], 'only a location is sent');
  assert.ok([...url.searchParams.values()].every(value => /^-?\d+(\.\d{1,2})?$/.test(value)));
  assert.equal(calls[0].init.headers['User-Agent'], 'Skycar/1.0 (https://example.com)');
  await assert.rejects(fetchForecast('9999'), /Unknown postcode/);
  await assert.rejects(createMetForecast({ contact: 'x', fetch: async () => new Response('', { status: 403 }) })('5000'), /403/);
});

function fakeDb({ rows = [], watch = [], record = () => true } = {}) {
  const calls = [];
  return {
    calls,
    from: () => ({ select: () => ({ in: async (_, wanted) => ({ data: rows.filter(row => wanted.includes(row.postcode)), error: null }) }) }),
    rpc: async (name, args) => { calls.push([name, args]); return { data: name === 'care_rain_watch' ? watch : name === 'care_record_rain_alert' ? record(args) : null, error: null }; },
  };
}
const saved = (postcode, checked) => ({ postcode, checked_at: at(checked), periods: [period(0, 5)] });

test('saved forecasts are shared, renewed after six hours, and a failing service is left alone', async () => {
  const fetched = [];
  const fetchForecast = async postcode => { fetched.push(postcode); if (postcode === '5010') throw new Error('down'); return [period(0, 80, 3)]; };
  const db = fakeDb({ rows: [saved('5000', -1), saved('5006', -7)] });
  const later = [];
  const found = await areaForecasts(['5000', '5000', '5006', '5007', '5010', '2000', null], { db, mode: 'on', fetchForecast, now, later: work => later.push(work) });
  assert.deepEqual(fetched, ['5007', '5010']);
  assert.deepEqual([...found.keys()].sort(), ['5000', '5006', '5007']);
  assert.equal(found.get('5006').periods[0].chance, 5, 'an ageing forecast is shown while it is renewed');
  await later[0]();
  assert.deepEqual(fetched, ['5007', '5010', '5006']);
  assert.deepEqual(db.calls.map(([name, args]) => [name, args.p_postcode]), [['care_save_weather_forecast', '5007'], ['care_save_weather_forecast', '5006']]);
  await areaForecasts(['5010'], { db, mode: 'on', fetchForecast, now: now + 60_000 });
  assert.equal(fetched.length, 3, 'not asked again within five minutes');
  await areaForecasts(['5008'], { db, mode: 'on', fetchForecast, now, savedOnly: true });
  assert.equal(fetched.length, 3);
  assert.equal((await areaForecasts(['5000'], { db, mode: 'off', fetchForecast, now })).size, 0);
  assert.equal((await areaForecasts(['5000'], { db: { from: () => ({ select: () => ({ in: async () => ({ data: null, error: {} }) }) }) }, mode: 'on', fetchForecast, now })).size, 0);
});

test('only likely rain raises an alert, and one failure does not stop the rest', async () => {
  const booking = (journey_id, postcode) => ({ journey_id, postcode, starts_at: at(24), ends_at: at(26) });
  const db = fakeDb({ watch: [booking('wet', '5000'), booking('dry', '5006'), booking('unknown', '5007'), booking('again', '5000')], record: args => args.p_id === 'wet' });
  const forecasts = async wanted => { assert.deepEqual(wanted, ['5000', '5006', '5007']); return new Map([['5000', area([period(24, 70, 4)])], ['5006', area([period(24, 40)])]]); };
  assert.deepEqual(await sendRainAlerts({ db, forecasts, now }), { checked: 3, alerted: 1, failed: 0 });
  assert.deepEqual(db.calls[1], ['care_record_rain_alert', { p_id: 'wet', p_starts_at: at(24), p_chance: 70, p_mm: 4 }]);
  assert.equal(db.calls.length, 3);
  assert.equal((await sendRainAlerts({ db: { rpc: async () => ({ error: {} }) }, forecasts, now })).failed, 1);
});

test('technician pages accept the weather and still refuse unknown fields', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const profile = { expert_id: id, business_name: 'Test', description: 'Test', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  const inbox = { profile, jobs: [], has_more: false };
  assert.ok(readTechnicianInbox({ ...inbox, rain_jobs: [id] }));
  assert.throws(() => readTechnicianInbox({ ...inbox, rain_jobs: ['x'] }), /Unsupported/);
  assert.throws(() => readTechnicianInbox({ ...inbox, other: [] }), /Unsupported/);
  const job = { id, kind: 'guest', vehicle: 'Test', service: 'repair', description: 'Test', postcode: '5000', state: 'scheduled', access: 'selected', created_at: at(0), appointment: { starts_at: at(1), ends_at: at(2) }, contact: null, photos: [] };
  assert.ok(readTechnicianDetail({ profile, job, weather: null }, id));
  assert.throws(() => readTechnicianDetail({ profile, job, storm: 1 }, id), /Unsupported/);
});
