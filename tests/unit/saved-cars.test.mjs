import test from "node:test";
import assert from "node:assert/strict";
import { garageCar, garageLabel, garageStyle, sameGarageCar } from "../../src/domain/garage/car-looks.ts";
import { validateVehicleInput } from "../../src/domain/garage/vehicles.mjs";
import { identifyHandlers } from "../../src/server/vehicle/identify-http.ts";
import { createSavedLookups, forgetOldLookups, lookupKeepDays } from "../../src/server/vehicle/lookup-results.ts";

// TEST123 is PlateAPI's practice plate; no real plate is used.
const plate = { text: "TEST123", state: "SA" };
const hilux = { make: "Toyota", model: "Hilux", year_from: 2015, year_to: 2020 };
const found = { cars: [hilux], style: "ute" };
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]);
const origin = "http://localhost:3000";
const send = (body, type) => new Request(`${origin}/api/v1/vehicles/identify`, { method: "POST", headers: { origin, "content-type": type }, body });
const typed = () => send(JSON.stringify({ plate: "TEST123", state: "SA" }), "application/json");

/** Stands in for the one table, with the few calls the code makes. */
function table({ fail = false } = {}) {
  const rows = new Map(), seen = [];
  const answer = data => Object.assign(Promise.resolve(fail ? { data: null, error: { message: "down" } } : { data, error: null }), { abortSignal() { return this; }, maybeSingle() { return this; } });
  const db = { from: name => { assert.equal(name, "vehicle_lookup_results"); return {
    select: () => ({ eq: (_, key) => ({ gt: (_column, since) => { seen.push(key); const row = rows.get(key); return answer(row && row.found_at > since ? { found: row.found } : null); } }) }),
    upsert: row => { seen.push(JSON.stringify(row)); if (!fail) rows.set(row.plate, structuredClone(row)); return answer(null); },
    delete: () => ({ lte: (_, since) => { for (const [key, row] of rows) if (row.found_at <= since) rows.delete(key); return answer(null); } }),
  }; } };
  return { db, rows, seen };
}

test("a plate already looked up is not paid for or counted again", async () => {
  const { db, rows, seen } = table();
  let paid = 0, counted = 0, photos = 0;
  const { create } = identifyHandlers({
    enabled: () => true, allow: () => true, saved: createSavedLookups({ db: () => db, secret: () => "s", days: 30 }),
    take: async () => { counted++; return "ok"; }, lookup: async () => { paid++; return found; },
    readPhoto: async () => { photos++; return { plate, style: "suv", colour: "white" }; },
  });
  const first = (await (await create(typed())).json()).data, second = (await (await create(typed())).json()).data;
  assert.deepEqual(second, first); assert.deepEqual([paid, counted], [1, 1]);
  const scanned = (await (await create(send(jpeg, "image/jpeg"))).json()).data;
  assert.deepEqual([scanned.cars, scanned.style, scanned.colour], [[hilux], "ute", "white"]);
  assert.deepEqual([paid, counted, photos], [1, 2, 1], "a photo still counts, because reading it costs money");
  assert.equal(rows.size, 1); assert.match([...rows.keys()][0], /^[0-9a-f]{64}$/);
  assert.doesNotMatch(seen.join(), /TEST123|white/, "neither the plate nor the colour is saved");
});

test("a plate with no car is not saved, and trouble with the saved lookups never stops a lookup", async t => {
  t.mock.method(console, "warn", () => {});
  const empty = table(), broken = table({ fail: true });
  const run = (db, lookup) => identifyHandlers({ enabled: () => true, allow: () => true, readPhoto: async () => assert.fail("unused"), saved: createSavedLookups({ db: () => db, secret: () => "s", days: 30 }), lookup }).create(typed());
  assert.equal((await (await run(empty.db, async () => null)).json()).data.status, "not_found"); assert.equal(empty.rows.size, 0);
  assert.equal((await (await run(broken.db, async () => found)).json()).data.status, "found");
});

test("saved lookups are per state, run out, are checked when read, and are deleted", async () => {
  const { db, rows } = table();
  let time = Date.parse("2027-01-01T00:00:00Z");
  const saved = createSavedLookups({ db: () => db, secret: () => "s", days: 30, now: () => time });
  await saved.save(plate, found);
  assert.deepEqual(await saved.read(plate), found);
  assert.equal(await saved.read({ ...plate, state: "VIC" }), null);
  time += 30 * 86_400_000 + 1;
  assert.equal(await saved.read(plate), null);
  await forgetOldLookups(db, 30, time); assert.equal(rows.size, 0);
  await saved.save(plate, { cars: [{ make: "Toyota" }], style: null });
  assert.equal(await saved.read(plate), null, "a row that isn't a car is looked up again");
  await forgetOldLookups(db, null, time); assert.equal(rows.size, 0, "switching saving off deletes what was saved");
  assert.deepEqual([undefined, "", "0", "91", "30 days", "30"].map(value => lookupKeepDays({ VEHICLE_LOOKUP_KEEP_DAYS: value })), [null, null, null, null, null, 30]);
});

test("a scanned car becomes a Garage car the Garage accepts, and reads the same when picked", () => {
  const car = garageCar(hilux, plate, "ute", "white");
  assert.deepEqual(validateVehicleInput(car, "create"), car);
  assert.equal(garageLabel(car), "2015–2020 Toyota Hilux, white");
  assert.equal(garageLabel(garageCar({ ...hilux, year_to: 2015 }, plate, null, null)), "2015 Toyota Hilux");
  assert.equal(garageLabel(garageCar({ ...hilux, year_to: null }, plate, null, null)), "Toyota Hilux", "an open range is not shown as one year");
  assert.doesNotMatch(garageLabel(car), /TEST123/);
  assert.ok(sameGarageCar(car, { ...car, registration: "test-123", registration_state: null }));
  assert.ok(!sameGarageCar(car, { ...car, registration_state: "VIC" })); assert.ok(!sameGarageCar({ ...car, registration: null }, { ...car, registration: null }));
  assert.equal(validateVehicleInput({ ...car, body_style: "van" }, "create").body_style, "van");
  assert.equal(garageStyle({ body_style: "van" }), "van");
  for (const bad of [{ year_to: 2014 }, { body_style: "boat" }, { colour: "<b>" }]) assert.throws(() => validateVehicleInput({ ...car, ...bad }, "create"));
});
