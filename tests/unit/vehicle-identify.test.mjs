import test from "node:test";
import assert from "node:assert/strict";
import { carLabel, practiceCar, readPhotoReading, readPlate, readPlateApi, readPlateRequest, tidyName } from "../../src/domain/vehicle/identify.ts";
import { carScanMode, createLookupLimiter, createPhotoReader, createPlateApiLookup, identifyHandlers } from "../../src/server/vehicle/identify-http.ts";
import { createSharedLimit } from "../../src/server/quoting/photo-check-limit.ts";
import { VEHICLE_LOOKUPS } from "../../src/server/vehicle/lookup-limit.ts";
import { SERVICE_CHOICES } from "../../src/domain/care/service-choices.ts";

// Made-up answers in the shape PlateAPI documents. TEST123 is its practice plate; no real plate is used.
const vehicle = (extra = {}) => ({ year_range: "2015-2020", lowest_year: 2015, highest_year: 2020, make: "TOYOTA", model: "HILUX", body: "UTE", engine: "2.8L", vehicle_id: "1", ...extra });
const answer = (extra = {}) => ({ success: true, vehicle: vehicle(), alternatives: [], match: "exact", ...extra });
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]);
const origin = "http://localhost:3000";
const send = (body, type = "application/json", headers = {}) => new Request(`${origin}/api/v1/vehicles/identify`, { method: "POST", headers: { origin, "content-type": type, ...headers }, body });
const typed = (plate = "TEST123", state = "SA") => send(JSON.stringify({ plate, state }));
const handler = options => identifyHandlers({ enabled: () => true, readPhoto: async () => { throw new Error("unused"); }, lookup: async () => null, allow: () => true, ...options }).create;

test("plates are tidied and anything that can't be a plate is refused", () => {
  assert.equal(readPlate(" test-123 "), "TEST123");
  for (const bad of ["", "A", "TEST123?x=1", "ABCDEFGHIJK", 5, null]) assert.equal(readPlate(bad), null);
  assert.deepEqual(readPlateRequest({ plate: "test 123", state: "VIC" }), { text: "TEST123", state: "VIC" });
  assert.equal(readPlateRequest({ plate: "TEST123", state: "XX" }), null);
  assert.equal(readPlateRequest({ plate: "TEST123", state: "SA", extra: 1 }), null);
});

test("names and years read naturally", () => {
  assert.equal(tidyName("MERCEDES-BENZ"), "Mercedes-Benz");
  assert.deepEqual(["GLC", "CX-5", "RAV4", "BMW", "KIA", "MAZDA3"].map(tidyName), ["GLC", "CX-5", "RAV4", "BMW", "Kia", "Mazda3"]);
  const car = { make: "Mercedes-Benz", model: "GLC", year_from: 2015, year_to: 2019 };
  assert.equal(carLabel(car, "white"), "2015–2019 Mercedes-Benz GLC, white");
  assert.equal(carLabel({ ...car, year_to: 2015 }, null), "2015 Mercedes-Benz GLC");
  assert.equal(carLabel({ ...car, year_to: null }, null), "Mercedes-Benz GLC, 2015 onwards");
});

test("a PlateAPI answer keeps distinct cars, once each, and the style only when they agree", () => {
  assert.deepEqual(readPlateApi(answer({ alternatives: [vehicle({ engine: "2.4L" })] })), { cars: [{ make: "Toyota", model: "Hilux", year_from: 2015, year_to: 2020 }], style: "ute" });
  const mixed = readPlateApi(answer({ match: "ambiguous", alternatives: [vehicle(), vehicle({ make: "MAZDA", model: "CX-5", body: null, highest_year: null })] }));
  assert.equal(mixed.cars.length, 2); assert.equal(mixed.style, null);
  assert.equal(readPlateApi({ success: false, vehicle: null, code: "not_found" }), null);
  assert.throws(() => readPlateApi({ success: false, vehicle: null, code: "internal_error" }));
  assert.throws(() => readPlateApi(answer({ vehicle: vehicle({ lowest_year: "2015" }) })));
});

test("a van is recognised from the plate record and from the photo", () => {
  for (const [body, style] of [["VAN", "van"], ["Panel Van", "van"], ["BUS", "van"], ["Caravan", null], ["CAB CHASSIS", "ute"]])
    assert.equal(readPlateApi(answer({ vehicle: vehicle({ make: "RENAULT", model: "MASTER", body }), alternatives: [] })).style, style, body);
  assert.equal(readPhotoReading({ status: "found", plate: "TEST123", state: "SA", body: "van", colour: "white" }).style, "van");
});

test("a photo answer keeps only a usable plate, style and colour", () => {
  assert.deepEqual(readPhotoReading({ status: "found", plate: "TEST123", state: null, body: "suv", colour: "white" }), { plate: { text: "TEST123", state: null }, style: "suv", colour: "white" });
  assert.deepEqual(readPhotoReading({ status: "retake", retake_reason: "no_plate", body: "truck", colour: "pink" }), { plate: null, style: null, colour: null });
  assert.throws(() => readPhotoReading({ status: "found", plate: "<b>" }));
});

test("one photo gives the car, its style and colour, and a plate with no state is looked up in SA", async () => {
  const asked = [];
  let clock = 0;
  const response = await handler({
    readPhoto: async photo => { assert.equal(photo.length, jpeg.length); clock += 900; return { plate: { text: "TEST123", state: null }, style: "suv", colour: "white" }; },
    lookup: async plate => { asked.push(plate); clock += 400; return { cars: [{ make: "Mercedes-Benz", model: "GLC", year_from: 2015, year_to: 2019 }], style: null }; }, now: () => clock,
  })(send(jpeg, "image/jpeg"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(asked, [{ text: "TEST123", state: "SA" }]);
  assert.deepEqual([body.data.status, body.data.style, body.data.colour], ["found", "suv", "white"]);
  assert.deepEqual(body.meta.timing, { photo_ms: 900, lookup_ms: 400 });
});

test("an unreadable plate or a failed lookup still gives the style and colour", async () => {
  const unread = await (await handler({ readPhoto: async () => ({ plate: null, style: "hatch", colour: "red" }), lookup: async () => assert.fail("nothing to look up") })(send(jpeg, "image/jpeg"))).json();
  assert.deepEqual([unread.data.status, unread.data.style, unread.data.colour], ["unreadable", "hatch", "red"]);
  const down = await (await handler({ readPhoto: async () => ({ plate: { text: "TEST123", state: "VIC" }, style: "ute", colour: null }), lookup: async () => { throw new Error("down"); } })(send(jpeg, "image/jpeg"))).json();
  assert.deepEqual([down.data.status, down.data.style, down.data.plate.state], ["lookup_unavailable", "ute", "VIC"]);
  assert.equal((await handler({})(send(jpeg, "image/jpeg"))).status, 503);
});

test("a photo sent only for the colour never looks its plate up", async () => {
  const request = new Request(`${origin}/api/v1/vehicles/identify?only=looks`, { method: "POST", headers: { origin, "content-type": "image/jpeg" }, body: jpeg }), counted = [];
  const body = await (await handler({ readPhoto: async () => ({ plate: { text: "TEST123", state: "SA" }, style: "suv", colour: "white" }), lookup: async () => assert.fail("must not look up"), take: async address => { counted.push(address); return "ok"; } })(request)).json();
  assert.deepEqual([body.data.plate, body.data.cars, body.data.style, body.data.colour], [null, [], "suv", "white"]); assert.equal(counted.length, 1, "reading the photo still counts");
});

test("requests that shouldn't cost a lookup never reach one", async () => {
  const lookup = async () => assert.fail("must not look up");
  assert.equal((await handler({ lookup, enabled: () => false })(typed())).status, 404);
  assert.equal((await handler({ lookup })(send("{}", "application/json", { origin: "https://elsewhere.example" }))).status, 403);
  assert.equal((await handler({ lookup })(typed("!!"))).status, 400);
  assert.equal((await handler({ lookup })(send("not a photo", "image/jpeg"))).status, 400);
  assert.equal((await handler({ lookup })(send(Buffer.alloc(1_000_001), "image/jpeg"))).status, 413);
  assert.equal((await handler({ lookup })(send("x", "text/plain"))).status, 415);
  assert.equal((await handler({ lookup, allow: () => false })(typed())).status, 429);
});

test("nothing logged names the plate or the car", async t => {
  const lines = [];
  t.mock.method(console, "info", line => lines.push(line)); t.mock.method(console, "error", line => lines.push(line));
  await handler({ lookup: async () => ({ cars: [{ make: "Toyota", model: "Hilux", year_from: 2015, year_to: 2020 }], style: "ute" }) })(typed());
  await handler({})(send(jpeg, "image/jpeg"));
  assert.equal(lines.length, 2);
  assert.doesNotMatch(lines.join(), /TEST123|Toyota|Hilux/i);
});

test("PlateAPI gets the key in a header, and the photo service gets only the photo", async () => {
  const calls = [];
  const fetcher = reply => async (url, init) => { calls.push({ url: String(url), init }); return Response.json(reply); };
  await createPlateApiLookup({ key: "test-key", fetch: fetcher(answer()) })({ text: "TEST123", state: "SA" });
  assert.equal(calls[0].url, "https://api.plateapi.com.au/api/v1/lookup?plate=TEST123&state=SA");
  assert.equal(calls[0].init.headers["X-API-Key"], "test-key");
  await createPhotoReader({ serviceUrl: "https://quotes.example", serviceKey: "k", fetch: fetcher({ status: "retake", body: null, colour: null }) })(jpeg);
  assert.equal(calls[1].url, "https://quotes.example/v1/photos/plate");
  assert.deepEqual(Object.keys(JSON.parse(calls[1].init.body)), ["image"]);
  await assert.rejects(createPlateApiLookup({ fetch: () => assert.fail("no key") })({ text: "TEST123", state: "SA" }));
});

test("it is off by default, and practice can never run in production", () => {
  assert.equal(carScanMode({}), "off");
  assert.equal(carScanMode({ VEHICLE_LOOKUP: "practice", SKYCAR_ENV: "staging" }), "practice");
  assert.equal(carScanMode({ VEHICLE_LOOKUP: "practice", SKYCAR_ENV: "production" }), "off");
  assert.equal(carScanMode({ VEHICLE_LOOKUP: "on", QUOTING_SERVICE_URL: "https://quotes.example" }), "off");
  assert.equal(carScanMode({ VEHICLE_LOOKUP: "on", QUOTING_SERVICE_URL: "https://quotes.example", PLATEAPI_KEY: "k" }), "on");
  assert.equal(practiceCar({ text: "ABC", state: "SA" }).status, "not_found");
});

test("one visitor can't use up the lookups", () => {
  let time = 0;
  const allow = createLookupLimiter({ perAddress: 2, total: 3, windowMs: 100, now: () => time });
  assert.deepEqual([allow("a"), allow("a"), allow("a"), allow("b"), allow("c")], [true, true, false, true, false]);
  time = 200; assert.equal(allow("a"), true);
});

test("a daily limit, or a count that can't be kept, stops the photo reader and the lookup", async t => {
  const logged = [];
  t.mock.method(console, "warn", line => logged.push(line)); t.mock.method(console, "error", line => logged.push(line));
  const paid = async () => assert.fail("must not cost anything");
  for (const reached of ["visitor_reached", "total_reached"]) for (const request of [typed(), send(jpeg, "image/jpeg", { "x-vercel-forwarded-for": "203.0.113.9" })]) {
    const response = await handler({ readPhoto: paid, lookup: paid, take: async () => reached })(request);
    const { error } = await response.json();
    assert.deepEqual([response.status, error.code, error.retryable], [429, "DAILY_LIMIT_REACHED", false]);
  }
  assert.equal((await handler({ readPhoto: paid, lookup: paid, take: async () => { throw new Error("down"); } })(typed())).status, 503);
  assert.equal(logged.length, 5); assert.doesNotMatch(logged.join(), /203\.0\.113\.9|TEST123/);
});

test("only a request that could cost money is counted, once, under a scrambled address", async () => {
  const calls = [];
  const take = createSharedLimit({ db: () => ({ rpc: async (...call) => { calls.push(call); return { data: "ok", error: null }; } }), secret: () => "s", count: VEHICLE_LOOKUPS });
  await handler({ take })(typed("!!"));
  await handler({ take, allow: () => false })(typed());
  assert.equal(calls.length, 0);
  assert.equal((await handler({ take })(typed())).status, 200);
  assert.equal(calls.length, 1);
  const [name, args] = calls[0];
  assert.equal(name, "vehicle_lookup_take"); assert.match(args.p_visitor, /^[0-9a-f]{64}$/);
  assert.deepEqual([args.p_per_visitor, args.p_total], [15, 50]);
});

test("the first screen offers four car services and anything else", () => assert.deepEqual(SERVICE_CHOICES.map(item => item.title), ["Scratch repair", "Dent repair", "Car cleaning", "Detailing", "Something else"]));

test("only PlateAPI's per-minute limit asks the customer to wait", async () => {
  const limited = code => createPlateApiLookup({ key: "test-key", fetch: async () => Response.json({ success: false, code }, { status: 429 }) });
  for (const [code, wait] of [["rate_limited", true], ["quota_exceeded", undefined]]) {
    const { create } = identifyHandlers({ enabled: () => true, readPhoto: () => assert.fail("no photo"), lookup: limited(code) });
    const response = await create(new Request("https://skycar.example/api/v1/vehicles/identify", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://skycar.example" }, body: JSON.stringify({ plate: "TEST123", state: "SA" }) }));
    const { data } = await response.json();
    assert.equal(data.status, "lookup_unavailable"); assert.equal(data.wait, wait);
  }
});
