import test from "node:test";
import assert from "node:assert/strict";
import { customerScan, panelUnclear, photoRequest, readServiceScan, scanSummary } from "../../src/domain/quoting/photo-scan.ts";
import { photoDisagrees } from "../../src/domain/quoting/panels.ts";
import { areaForPricing } from "../../src/server/quoting/photo-checks.ts";
import { createSharedLimit, visitorOf } from "../../src/server/quoting/photo-check-limit.ts";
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

test("a daily limit stops the check before it costs anything, and says so", async t => {
  const logged = [];
  t.mock.method(console, "warn", line => logged.push(line));
  t.mock.method(console, "error", () => {});
  let scans = 0;
  const scan = async () => { scans++; return readServiceScan(answer()); };
  for (const reached of ["visitor_reached", "total_reached"]) {
    const response = await api({ scan, take: async () => reached }).create(post({ headers: { "x-vercel-forwarded-for": "203.0.113.9" } }));
    assert.equal(response.status, 429);
    const { error } = await response.json();
    assert.equal(error.code, "DAILY_LIMIT_REACHED"); assert.equal(error.retryable, false);
  }
  assert.equal(logged.length, 2); assert.ok(!logged.join().includes("203.0.113.9"));
  assert.equal((await api({ scan, take: async () => { throw new Error("down"); } }).create(post())).status, 503);
  assert.equal(scans, 0);
  assert.equal((await api({ scan, take: async () => "ok" }).create(post())).status, 200);
});

test("the shared limit counts a scrambled address and refuses to guess when the count fails", async () => {
  const calls = [];
  let reply = { data: "ok", error: null };
  const take = createSharedLimit({ db: () => ({ rpc: async (...call) => { calls.push(call); return reply; } }), secret: () => "s" });
  assert.equal(await take("203.0.113.9"), "ok");
  const [name, args] = calls[0];
  assert.equal(name, "photo_check_take"); assert.match(args.p_visitor, /^[0-9a-f]{64}$/);
  assert.deepEqual([args.p_per_visitor, args.p_total], [60, 500]);
  for (reply of [{ data: null, error: { message: "x" } }, { data: "other", error: null }]) await assert.rejects(take("203.0.113.9"));
});

test("one home's IPv6 addresses count as one visitor", () => {
  assert.equal(visitorOf("203.0.113.9"), "203.0.113.9");
  assert.equal(visitorOf("2001:db8:0:12::1"), "2001:db8:0:12");
  assert.equal(visitorOf("2001:DB8::12:a:b:c:d"), "2001:db8:0:12");
  assert.equal(visitorOf("2001:0db8:0000:0012:a:b:c:d"), "2001:db8:0:12");
  assert.equal(visitorOf("2001:db8::1"), "2001:db8:0:0");
  assert.equal(visitorOf("::ffff:203.0.113.9"), "::ffff:203.0.113.9");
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

test("the panel the customer chose is used unless the photo clearly shows another one", async () => {
  const seals = [];
  const check = async (chosen, detected_panel) => {
    const { create } = api({ sealSecret: "k", scan: async ({ panel }) => { seals.push(panel); return readServiceScan(answer({ detected_panel })); } });
    const { data } = await (await create(post({ panel: `auto&chosen=${chosen}` }))).json();
    return { seen: data.detected_panel, sealed: panelsOf(data.damage) };
  };
  const panelsOf = damage => ["left-guard", "right-guard", "front-whole", "front-left-bumper"].filter(panel => areaForPricing({ panel, parts: [panel], damage: "scratch", photos: 1, checks: [damage] }, "k").seen);
  assert.deepEqual(await check("left-guard", null), { seen: null, sealed: ["left-guard"] });
  assert.deepEqual(await check("left-guard", "left-guard"), { seen: "left-guard", sealed: ["left-guard"] });
  assert.deepEqual(await check("left-guard", "right-guard"), { seen: "right-guard", sealed: ["right-guard"] });
  assert.deepEqual(await check("front-left-bumper", "front-whole"), { seen: "front-whole", sealed: ["front-left-bumper"] });
  assert.deepEqual(seals, Array(4).fill("auto"));
  for (const bad of ["auto&chosen=wheel", "left-guard&chosen=left-guard"]) assert.equal((await api().create(post({ panel: bad }))).status, 400);
});

test("only a real difference between the chosen and the photographed panel is worth a question", () => {
  for (const [chosen, seen] of [["left-guard", "right-guard"], ["front-whole", "rear-whole"], ["front-left-bumper", "front-right-bumper"], ["left-front-door", "left-rear-door"], ["left-sill", "right-front-door"]]) assert.equal(photoDisagrees(chosen, seen), true, `${chosen} ${seen}`);
  for (const [chosen, seen] of [["left-guard", "left-guard"], ["front-whole", "front-left-bumper"], ["rear-right-bumper", "rear-whole"], ["left-sill", "left-front-door"], ["right-a-pillar", "right-guard"]]) assert.equal(photoDisagrees(chosen, seen), false, `${chosen} ${seen}`);
});

test("a second photo is only asked for when the first isn't enough, with the view that helps", () => {
  const found = { ...customerScan(readServiceScan(answer())), detected_panel: "left-guard" }, unsure = customerScan(readServiceScan(answer({ marks: [mark({ sure: false })] })));
  const ask = (check, view = "wide") => { const wanted = photoRequest({ [view]: { check } }, "left front guard", "Show all of it."); return wanted && [wanted.view, wanted.replaces]; };
  const retake = retake_reason => ({ status: "retake", retake_reason, marks: [], detected_panel: null });
  for (const enough of [found, { ...found, detected_panel: undefined }, "checking", "failed", undefined]) assert.equal(ask(enough), null);
  assert.deepEqual(ask({ ...found, detected_panel: null }), ["wide", false]);
  assert.deepEqual(ask({ ...unsure, detected_panel: "left-guard" }), ["close", false]);
  assert.deepEqual(ask({ status: "none_found", retake_reason: null, marks: [] }), ["close", false]);
  assert.deepEqual(ask({ status: "none_found", retake_reason: null, marks: [] }, "close"), ["close", true]);
  assert.deepEqual(["too_blurry", "too_dark", "wrong_subject", "too_far"].map(reason => ask(retake(reason))), [["wide", true], ["wide", true], ["wide", true], ["close", false]]);
  assert.match(photoRequest({ wide: { check: retake("wrong_subject") } }, "left front guard", "Show all of it.").why, /left front guard/);
  assert.equal(photoRequest({ wide: { check: retake("too_far") }, close: { check: "failed" } }, "x", "y"), null, "never more than one extra photo");
  assert.equal(photoRequest({}, "x", "y"), null);
});

test("a panel no photo shows is left for a technician, but a check that failed changes nothing", () => {
  const found = { status: "found", retake_reason: null, marks: [] }, wrong = { status: "retake", retake_reason: "wrong_subject", marks: [] };
  const lost = { ...found, detected_panel: null }, named = { ...found, detected_panel: "left-guard" };
  // A close-up nobody can place; the customer insists and the photo is refused as that panel; a second photo that doesn't help either.
  for (const unclear of [[lost], [wrong], [{ ...wrong, detected_panel: null }], [lost, wrong], [lost, "failed"], [lost, undefined]]) assert.equal(panelUnclear(unclear), true, JSON.stringify(unclear));
  for (const clear of [[], ["failed"], ["checking"], [undefined], [named], [found], [lost, named], [wrong, found]]) assert.equal(panelUnclear(clear), false, JSON.stringify(clear));
});
