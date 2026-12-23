import test from "node:test";
import assert from "node:assert/strict";
import { customerScan, readServiceScan, scanSummary } from "../../src/domain/quoting/photo-scan.ts";
import { createPhotoScanner, createScanLimiter, photoScanEnabled, photoScanHandlers } from "../../src/server/quoting/photo-scan-http.ts";

const mark = (extra = {}) => ({
  ring: { cx: 0.4, cy: 0.5, rx: 0.1, ry: 0.2 }, kind: "scratch", size: "5_to_15cm", paint: "surface_only", place: "flat", sure: true,
  similar: { jobs: 4, low_cents: 38000, high_cents: 50000 }, ...extra,
});
const answer = (extra = {}) => ({ status: "found", retake_reason: null, marks: [mark()], scan_version: "v", library_version: "v", scan_id: "scan_1", ...extra });
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400)]);
const origin = "http://127.0.0.1:3000";
const post = ({ panel = "left-guard", body = jpeg, headers = {} } = {}) => new Request(`${origin}/api/v1/quoting/photo-scans?panel=${panel}`, {
  method: "POST", body, headers: { origin, "content-type": "image/jpeg", ...headers },
});
const api = (options = {}) => photoScanHandlers({ enabled: () => true, scan: async () => readServiceScan(answer()), ...options });

test("the customer's answer keeps the ring and leaves out past prices", () => {
  assert.deepEqual(customerScan(readServiceScan(answer())), {
    status: "found", retake_reason: null, marks: [{ ring: { cx: 0.4, cy: 0.5, rx: 0.1, ry: 0.2 }, kind: "scratch", sure: true, similar_jobs: 4 }],
  });
});

test("an answer that doesn't add up is refused instead of drawn", () => {
  for (const bad of [null, [], {}, answer({ marks: [] }), answer({ status: "none_found" }), answer({ status: "retake", marks: [] }), answer({ status: "other" }),
    answer({ marks: Array(6).fill(mark()) }), answer({ marks: [mark({ kind: "ding" })] }), answer({ marks: [mark({ sure: "yes" })] }), answer({ marks: [mark({ similar: null })] }), answer({ marks: [mark({ size: "big" })] }), answer({ scan_version: "" }),
    answer({ marks: [mark({ similar: { jobs: 4, low_cents: 5, high_cents: null } })] }), answer({ marks: [mark({ similar: { jobs: 4, low_cents: 5, high_cents: 4 } })] }),
    answer({ marks: [mark({ ring: { cx: 1.2, cy: 0.5, rx: 0.1, ry: 0.1 } })] }), answer({ marks: [mark({ ring: { cx: 0.2, cy: 0.5, rx: 0, ry: 0.1 } })] }),
    answer({ marks: [mark({ ring: { cx: "0.2", cy: 0.5, rx: 0.1, ry: 0.1 } })] })]) assert.throws(() => readServiceScan(bad));
});

test("the summary says only what the photo check knows", () => {
  const say = extra => scanSummary(customerScan(readServiceScan(answer(extra))));
  const few = { jobs: 2, low_cents: null, high_cents: null };
  assert.equal(say(), "We ringed a scratch. It’s similar to 4 past repairs.");
  assert.equal(say({ marks: [mark({ similar: few })] }), "We ringed a scratch.");
  assert.equal(say({ marks: [mark({ similar: few, sure: false, kind: "dent" })] }), "We ringed what might be a dent.");
  assert.equal(say({ marks: [mark({ similar: few, kind: "rust" })] }), "We ringed some rust.");
  assert.equal(say({ marks: [mark({ similar: few }), mark({ similar: few })] }), "We ringed 2 marks.");
  assert.match(say({ status: "none_found", marks: [] }), /couldn’t spot/);
  assert.match(say({ status: "retake", marks: [], retake_reason: "too_dark" }), /dark/);
});

test("photo checks stay off until they are switched on and the service has an address", async () => {
  assert.equal(photoScanEnabled({}), false);
  assert.equal(photoScanEnabled({ QUOTING_SERVICE_URL: "https://quotes.example" }), false);
  assert.equal(photoScanEnabled({ QUOTING_PHOTO_SCAN: "on" }), false);
  assert.equal(photoScanEnabled({ QUOTING_PHOTO_SCAN: "on", QUOTING_SERVICE_URL: "https://quotes.example" }), true);
  let called = false;
  const response = await api({ enabled: () => false, scan: async () => { called = true; } }).create(post());
  assert.equal(response.status, 404); assert.equal(called, false);
});

test("only one JPEG of a known panel, sent from Skycar, reaches the service", async () => {
  const seen = [];
  const { create } = api({ scan: async input => { seen.push(input); return readServiceScan(answer()); } });
  const ok = await create(post());
  assert.equal(ok.status, 200); assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal((await ok.json()).data.marks.length, 1);
  assert.equal(seen[0].panel, "left-guard"); assert.ok(jpeg.equals(seen[0].photo));
  for (const [status, options] of [[400, { panel: "nonsense" }], [400, { panel: "left-mirror" }], [400, { body: Buffer.alloc(400) }], [400, { body: jpeg.subarray(0, 50) }],
    [403, { headers: { origin: "https://elsewhere.example" } }], [415, { headers: { "content-type": "image/png" } }], [413, { body: Buffer.concat([jpeg, Buffer.alloc(1_000_000)]) }]])
    assert.equal((await create(post(options))).status, status, JSON.stringify([status, options.panel, options.headers]));
  assert.equal(seen.length, 1);
});

test("a failed check answers 503 and logs neither the photo nor the reason", async t => {
  const logged = [];
  t.mock.method(console, "error", line => logged.push(line));
  const response = await api({ scan: async () => { throw new Error("secret detail"); } }).create(post());
  assert.equal(response.status, 503);
  assert.ok(!(await response.text()).includes("secret")); assert.equal(logged.length, 1); assert.ok(!logged[0].includes("secret"));
});

test("too many photos from one address are slowed down without blocking others", () => {
  let time = 1_000_000;
  const allow = createScanLimiter({ perAddress: 2, total: 4, windowMs: 1000, now: () => time });
  assert.deepEqual(["a", "a", "a", "b", "b", "c"].map(allow), [true, true, false, true, true, false]);
  time += 1000;
  assert.equal(allow("a"), true);
});

test("the service gets the panel and photo with the key, over HTTPS only", async () => {
  let sent;
  const fetcher = async (url, options) => { sent = { url: String(url), options }; return Response.json(answer()); };
  const input = { panel: "left-guard", photo: jpeg };
  await createPhotoScanner({ serviceUrl: "https://quotes.example/base", serviceKey: "k", fetch: fetcher })(input);
  assert.equal(sent.url, "https://quotes.example/base/v1/photos/scan");
  assert.equal(sent.options.headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(sent.options.body), { panel: "left-guard", image: jpeg.toString("base64") });
  await assert.rejects(createPhotoScanner({ serviceUrl: "http://quotes.example", environment: "staging", fetch: fetcher })(input), /HTTPS/);
  await assert.rejects(createPhotoScanner({ fetch: fetcher })(input), /not configured/);
  await assert.rejects(createPhotoScanner({ serviceUrl: "https://quotes.example", fetch: async () => new Response("", { status: 503 }) })(input), /503/);
});
