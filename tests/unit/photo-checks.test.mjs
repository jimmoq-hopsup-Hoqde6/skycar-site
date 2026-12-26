import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { customerScan, markDetails, readJobPhotoChecks, readServiceScan } from "../../src/domain/quoting/photo-scan.ts";
import { areaForPricing, readSavedPhotoChecks, savePhotoChecks, sealDamage, sealPhotoCheck } from "../../src/server/quoting/photo-checks.ts";
import { photoScanHandlers } from "../../src/server/quoting/photo-scan-http.ts";
import { readTechnicianDetail } from "../../src/domain/technician/inbox.mjs";
import { guestHandler } from "../../src/server/care/guest-http.mjs";

const mark = (extra = {}) => ({
  ring: { cx: 0.4, cy: 0.5, rx: 0.1, ry: 0.2 }, kind: "dent", size: "5_to_15cm", paint: "through_paint", place: "edge_or_crease", sure: true,
  similar: { jobs: 4, low_cents: 38000, high_cents: 50000 }, ...extra,
});
const scan = readServiceScan({ status: "found", retake_reason: null, marks: [mark()], scan_version: "v1" });
const secret = "test-secret", requestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const photo = text => { const bytes = Buffer.from(text); return { bytes, hash: createHash("sha256").update(bytes).digest("hex") }; };
const seal = (item, key = secret) => sealPhotoCheck(item.bytes, { panel: "left-guard", scan }, key);
const recorder = (error = null) => {
  const saved = [];
  return { saved, from: table => ({ upsert: async (rows, options) => { saved.push({ table, rows, options }); return { error }; } }) };
};
const save = async (photos, seals, options = {}) => { const db = recorder(options.error); await savePhotoChecks({ db, requestId, photos, seals, secret, ...options }); return db.saved; };

test("a check is kept with the photo it was made from, wherever that photo ends up", async () => {
  const [door, guard] = [photo("door"), photo("guard")];
  const [saved] = await save([door, guard], [seal(guard)]);
  assert.equal(saved.table, "care_request_photo_checks");
  assert.deepEqual(saved.rows, [{ request_id: requestId, slot: 2, panel: "left-guard", marks: [mark()], scan_version: "v1" }]);
});

test("a swapped photo, a changed seal, another key and junk are all ignored", async () => {
  const guard = photo("guard"), good = seal(guard);
  const changed = Buffer.from(good, "base64url"); changed[40] ^= 1;
  for (const seals of [[seal(photo("other"))], [changed.toString("base64url")], [seal(guard, "another-secret")], ["", "abc", null, 5, {}], ["x".repeat(9000)], [], undefined, "text"])
    assert.deepEqual(await save([guard], seals), []);
  assert.deepEqual(await save([guard], [good], { secret: undefined }), []);
  assert.deepEqual(await save([], [good]), []);
});

test("a check that can't be saved is logged without detail and never fails the request", async t => {
  const logged = []; t.mock.method(console, "error", line => logged.push(line));
  const guard = photo("guard");
  await save([guard], [seal(guard)], { error: { message: "secret detail" } });
  await savePhotoChecks({ db: { from: () => { throw new Error("secret detail"); } }, requestId, photos: [guard], seals: [seal(guard)], secret });
  assert.deepEqual(logged, Array(2).fill('{"event":"photo_checks_not_saved"}'));
});

test("the customer gets the ring and an unreadable seal, never past prices", async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400)]);
  const send = async sealSecret => {
    const { create } = photoScanHandlers({ enabled: () => true, scan: async () => scan, sealSecret });
    const response = await create(new Request("http://127.0.0.1:3000/api/v1/quoting/photo-scans?panel=left-guard", { method: "POST", body: jpeg, headers: { origin: "http://127.0.0.1:3000", "content-type": "image/jpeg" } }));
    return (await response.json()).data;
  };
  const { seal: value, damage, ...rest } = await send(secret);
  assert.deepEqual(rest, customerScan(scan));
  assert.doesNotMatch(JSON.stringify(rest) + Buffer.from(damage, "base64url").toString("latin1") + Buffer.from(value, "base64url").toString("latin1"), /38000|cents/);
  const [saved] = await save([{ hash: createHash("sha256").update(jpeg).digest("hex") }], [value]);
  assert.equal(saved.rows[0].slot, 1);
  const unsealed = await send(undefined); assert.ok(!("seal" in unsealed) && !("damage" in unsealed));
});

test("the seals travel beside the request and never enter the saved request details", async () => {
  let seen;
  const handle = guestHandler({ enabled: () => true, save: async (key, payload, request, photos, areas, checks) => { seen = { payload, checks }; return { id: requestId, stage: "request_received", created_at: "2026-12-23T00:00:00Z" }; } });
  const details = { name: "Test Person", email: "test@example.com", phone: "00000000", suburb: "Adelaide", postcode: "5000", vehicle: "Test car", service: "repair", description: "Dented guard panel", preferred_window: "flexible", consent: true };
  const response = await handle(new Request("http://localhost:3000/api/v1/care/guest-requests", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", "idempotency-key": requestId }, body: JSON.stringify({ ...details, photo_checks: ["sealed"] }) }));
  assert.equal(response.status, 201);
  assert.deepEqual(seen.checks, ["sealed"]); assert.equal("photo_checks" in seen.payload, false);
});

test("technicians get checks only for photos on the job; unreadable ones are left out", async t => {
  t.mock.method(console, "error", () => {});
  const reading = result => { const query = { select: () => query, eq: () => query, in: () => query, order: async () => result }; return { from: () => query }; };
  const rows = [{ slot: 1, panel: "left-guard", marks: [mark()] }];
  const [check] = await readSavedPhotoChecks(reading({ data: rows, error: null }), requestId, [1, 2]);
  assert.equal(check.slot, 1); assert.match(check.label, /guard/i); assert.deepEqual(check.marks, [mark()]);
  assert.deepEqual(await readSavedPhotoChecks(reading({ data: null, error: { message: "no table" } }), requestId, [1]), []);
  assert.deepEqual(await readSavedPhotoChecks(reading({ data: [{ ...rows[0], marks: [mark({ ring: null })] }], error: null }), requestId, [1]), []);
  assert.deepEqual(await readSavedPhotoChecks({ from: () => assert.fail("nothing to look up") }, requestId, []), []);
});

test("a job's checks are refused when they don't match its photos", () => {
  const check = { slot: 1, label: "Left guard", marks: [mark()] };
  assert.deepEqual(readJobPhotoChecks([check], [1]), [check]);
  for (const bad of [null, [{ ...check, slot: 2 }], [check, check], [{ ...check, label: "" }], [{ ...check, marks: [] }]]) assert.throws(() => readJobPhotoChecks(bad, [1]));
  const detail = checks => ({
    profile: { expert_id: requestId, business_name: "Test", description: "Test", services: ["repair"], postcodes: ["5000"], insurance_valid_until: "2030-12-31" },
    job: { id: requestId, kind: "guest", vehicle: "Test car", service: "repair", description: "Dent", postcode: "5000", state: "review", access: "invited", created_at: "2026-12-23T00:00:00Z", appointment: null, contact: null, photos: [1] },
    photo_checks: checks,
  });
  assert.ok(readTechnicianDetail(detail([check]), requestId));
  assert.throws(() => readTechnicianDetail(detail([{ ...check, slot: 3 }]), requestId));
});

test("a mark is described in a repairer's words", () => {
  assert.equal(markDetails(mark()), "Dent, 5 to 15 cm, through the paint, on an edge or crease");
  assert.match(markDetails(mark({ sure: false, place: "flat" })), /^Possible .*dent, 5 to 15 cm, through the paint$/);
});

test("only sure marks of the same panel reach the price, and only when Skycar sealed them", () => {
  const found = { panel: "left-guard", scan: { ...scan, marks: [mark(), mark({ kind: "scratch", sure: false })] } };
  const area = { panel: "left-guard", parts: ["left-guard"], damage: "unsure", photos: 1 }, damage = sealDamage(found, secret);
  assert.deepEqual(areaForPricing({ ...area, checks: [damage] }, secret), { ...area, seen: [{ kind: "dent", size: "5_to_15cm", paint: "through_paint" }] });
  assert.ok(damage.length < 1_200, "five marks must still fit the limit on the way back");
  assert.ok(sealDamage({ ...found, scan: { ...scan, marks: Array(5).fill(mark({ kind: "scratch_and_dent" })) } }, secret).length < 1_200);
  assert.equal(sealDamage({ ...found, scan: { ...scan, marks: [mark({ sure: false })] } }, secret), null);
  // Another panel, a changed seal, a photo check's own seal, another key or no key: the area is priced as selected.
  assert.deepEqual(areaForPricing({ ...area, panel: "right-guard", checks: [damage] }, secret), { ...area, panel: "right-guard" });
  for (const [checks, key] of [[[`${damage.slice(0, -4)}AAAA`, "", "x"], secret], [[seal(photo("guard"))], secret], [[damage], "another-secret"], [[damage], undefined], [[], secret]])
    assert.deepEqual(areaForPricing({ ...area, checks }, key), area);
});
