import test from "node:test";
import assert from "node:assert/strict";
import {
  FAMILIES, PART_OPTIONS, PDR_ONLY, VIEWS, areaName, homeView, parentPart, photoSteps, shapesFor,
} from "../../src/domain/quoting/panels.ts";
import {
  EstimateInputError, PREVIEW_PRICING_VERSION, customerEstimate, formatRange, previewEstimate, readEstimateRequest, readServiceEstimate,
} from "../../src/domain/quoting/estimate.ts";
import { readJobEstimate } from "../../src/domain/quoting/job-estimate.mjs";
import { createEstimateProvider, estimateHandlers } from "../../src/server/quoting/estimate-http.ts";

const area = (panel, extra = {}) => ({ panel, parts: [panel], damage: "scratch", photos: 1, ...extra });

test("every view has tappable panels and left/right sides mirror each other", () => {
  for (const view of VIEWS) assert.ok(shapesFor(view).length > 5, view);
  const right = shapesFor("right").map(s => s.key.replace("right", "SIDE")).sort();
  const left = shapesFor("left").map(s => s.key.replace("left", "SIDE")).sort();
  assert.deepEqual(left, right);
});

test("a door groups its mirror, handle and flare, and each add-on points back to the door", () => {
  assert.deepEqual(FAMILIES.get("left-front-door"), ["left-front-door", "left-mirror", "left-front-handle", "left-front-door-flare"]);
  assert.equal(parentPart("left-mirror"), "left-front-door");
  assert.equal(parentPart("front-whole"), "front-whole");
  assert.equal(areaName("left-front-door", ["left-front-door", "left-mirror"]), "Left front door · Door + Mirror cap");
  assert.equal(areaName("left-front-door", ["left-front-handle"]), "Left front door handle");
});

test("parts open on the view that shows them and PDR-only parts are listed separately", () => {
  assert.equal(homeView("left-quarter"), "left");
  assert.equal(homeView("rear-whole"), "rear");
  assert.equal(homeView("boot"), "rear");
  assert.equal(homeView("bonnet"), "front");
  assert.ok(PDR_ONLY.has("roof"));
  assert.ok(!PART_OPTIONS.some(o => PDR_ONLY.has(o.key)));
});

test("dents ask for an extra angled photo, scratches do not", () => {
  assert.equal(photoSteps("right-guard", "scratch").length, 2);
  assert.equal(photoSteps("right-guard", "dent").at(-1).id, "angle");
});

test("estimate requests accept only known panels, their own add-ons, a damage type and a photo count", () => {
  const ok = readEstimateRequest({ areas: [area("left-front-door", { parts: ["left-front-door", "left-mirror"] })] });
  assert.deepEqual(ok.areas[0].parts, ["left-front-door", "left-mirror"]);
  const bad = [
    {}, { areas: [] }, { areas: [area("not-a-panel")] },
    { areas: [area("left-mirror")] }, // an add-on is sent under its door, not on its own
    { areas: [area("left-front-door", { parts: ["right-mirror"] })] },
    { areas: [area("left-front-door", { parts: ["left-front-door", "left-front-door"] })] },
    { areas: [area("left-guard", { damage: "rust" })] },
    { areas: [area("left-guard", { photos: 0 })] },
    { areas: [area("left-guard", { checks: "sealed" })] }, { areas: [area("left-guard", { checks: [5] })] },
    { areas: [area("left-guard", { checks: Array(4).fill("sealed") })] }, { areas: [area("left-guard", { checks: ["x".repeat(1201)] })] },
    { areas: Array.from({ length: 13 }, () => area("left-guard")) },
  ];
  for (const body of bad) assert.throws(() => readEstimateRequest(body), EstimateInputError, JSON.stringify(body));
});

test("preview estimate uses Marcel's typical quotes and adds A$300–500 per extra panel", () => {
  const door = previewEstimate(readEstimateRequest({ areas: [area("right-front-door")] }));
  assert.equal(door.source, "preview");
  assert.equal(door.preliminary, true);
  assert.equal(door.pricing_version, PREVIEW_PRICING_VERSION);
  assert.deepEqual([door.low_cents, door.high_cents], [54545, 63636]); // A$600–700 as quoted, incl. GST

  const guardDent = previewEstimate(readEstimateRequest({ areas: [area("right-guard", { damage: "dent" })] }));
  assert.deepEqual([guardDent.low_cents, guardDent.high_cents], [54545, 63636]);

  const two = previewEstimate(readEstimateRequest({ areas: [area("front-whole"), area("left-quarter", { damage: "dent" })] }));
  assert.equal(two.status, "estimated");
  assert.equal(two.lines[0].label, "Left rear quarter panel"); // most expensive panel priced in full
  assert.deepEqual([two.lines[1].low_cents, two.lines[1].high_cents], [27273, 45455]);
  assert.deepEqual([two.low_cents, two.high_cents], [90909, 118182]);
});

test("parts without a typical quote are left for a technician instead of guessed", () => {
  const handle = previewEstimate(readEstimateRequest({ areas: [area("left-front-door", { parts: ["left-front-handle"] })] }));
  assert.equal(handle.status, "needs_review");
  assert.equal(handle.low_cents, null);
  assert.equal(handle.lines[0].note, "A technician will price this part.");
  const mixed = previewEstimate(readEstimateRequest({ areas: [area("bonnet", { damage: "dent" }), area("rear-whole")] }));
  assert.equal(mixed.status, "needs_review");
  assert.deepEqual([mixed.low_cents, mixed.high_cents], [38182, 50000]);
});

test("service answers are checked before customers see them", () => {
  const request = readEstimateRequest({ areas: [area("right-guard")] });
  const good = { status: "estimated", currency: "AUD", low_cents: 45000, high_cents: 52000, pricing_version: "ridge-2026-12", estimate_id: "est_1",
    lines: [{ panel: "right-guard", label: "Right front guard", low_cents: 45000, high_cents: 52000 }] };
  const estimate = readServiceEstimate(good, request);
  assert.equal(estimate.source, "service");
  assert.equal(estimate.preliminary, true);
  for (const broken of [
    { ...good, currency: "USD" }, { ...good, low_cents: 60000 }, { ...good, high_cents: null },
    { ...good, lines: [{ ...good.lines[0], panel: "left-guard" }] }, { ...good, pricing_version: "" }, null,
  ]) assert.throws(() => readServiceEstimate(broken, request));
});

test("formatRange shows Australian dollars", () => {
  assert.equal(formatRange(42000, 55000), "A$420–550");
  assert.equal(formatRange(130000, 130000), "A$1,300");
});

const post = (body, headers = {}) => new Request("http://localhost:3000/api/v1/quoting/estimates", {
  method: "POST", headers: { origin: "http://localhost:3000", "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("the estimate endpoint returns the provider's estimate", async () => {
  const seen = [];
  const api = estimateHandlers({ requestEstimate: async input => { seen.push(input); return previewEstimate(input); } });
  const response = await api.create(post({ areas: [area("right-front-door")] }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  // Quoted A$600 incl. GST = A$545.45 technician price; + 15% fee + GST = A$690, as the booking card would show (D-011).
  assert.equal(body.data.low_cents, 69000);
  assert.equal(body.data.high_cents, 80499);
  assert.equal(body.data.basis, "customer_total");
  assert.equal(body.data.lines[0].low_cents, 69000);
  assert.equal(seen.length, 1);
});

test("customers see the all-in price: technician price, 15% service fee, then GST on the whole", () => {
  const technician = previewEstimate(readEstimateRequest({ areas: [area("front-whole"), area("left-quarter", { damage: "dent" })] }));
  assert.equal(technician.basis, "technician");
  assert.deepEqual([technician.low_cents, technician.high_cents], [90909, 118182]);
  const customer = customerEstimate(technician);
  assert.equal(customer.basis, "customer_total");
  // $909.09 -> +$136.36 fee -> +$104.55 GST = $1,150 ; i.e. Marcel's $1,000–1,300 incl. GST plus Skycar's 15%
  assert.deepEqual([customer.low_cents, customer.high_cents], [115000, 149500]);
  assert.deepEqual(customer.lines.map(line => [line.low_cents, line.high_cents]), [[80499, 92000], [34500, 57500]]);
  assert.equal(customer.pricing_version, technician.pricing_version);
  // Converting twice never adds the fee twice.
  assert.deepEqual(customerEstimate(customer), customer);
  // Parts left for a technician stay unpriced.
  const handle = customerEstimate(previewEstimate(readEstimateRequest({ areas: [area("left-front-door", { parts: ["left-front-handle"] })] })));
  assert.equal(handle.low_cents, null);
  assert.equal(handle.lines[0].high_cents, null);
});

test("the estimate endpoint rejects bad input, other sites and oversized bodies", async () => {
  const api = estimateHandlers({ requestEstimate: async () => assert.fail("provider must not be called") });
  assert.equal((await api.create(post({ areas: [] }))).status, 400);
  assert.equal((await api.create(post("{nope"))).status, 400);
  assert.equal((await api.create(post({ areas: [area("right-guard")] }, { origin: "https://evil.example" }))).status, 403);
  assert.equal((await api.create(post({ areas: [area("right-guard")] }, { "content-type": "text/plain" }))).status, 415);
  assert.equal((await api.create(post({ pad: "x".repeat(33_000) }))).status, 413);
});

test("a service failure becomes one retryable 503 with no internal details", async () => {
  const api = estimateHandlers({ requestEstimate: async () => { throw new Error("secret upstream detail"); } });
  const original = console.error; console.error = () => {};
  try {
    const response = await api.create(post({ areas: [area("right-guard")] }));
    assert.equal(response.status, 503);
    const text = await response.text();
    assert.match(text, /ESTIMATE_UNAVAILABLE/);
    assert.doesNotMatch(text, /secret upstream/);
  } finally { console.error = original; }
});

test("the provider calls the separate AI quoting service when it is configured", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return Response.json({ status: "estimated", currency: "AUD", low_cents: 45000, high_cents: 52000, pricing_version: "v1",
      lines: [{ panel: "right-guard", label: "Right front guard", low_cents: 45000, high_cents: 52000 }] });
  };
  const provider = createEstimateProvider({ serviceUrl: "https://quoting.example/api", serviceKey: "test-key", environment: "production", fetch: fakeFetch });
  const estimate = await provider(readEstimateRequest({ areas: [area("right-guard")] }));
  assert.equal(estimate.source, "service");
  assert.equal(calls[0].url, "https://quoting.example/api/v1/estimates");
  assert.equal(calls[0].init.headers.Authorization, "Bearer test-key");
  assert.deepEqual(JSON.parse(calls[0].init.body), { areas: [area("right-guard")] });
});

test("without the service, preview pricing is used outside production and nothing is invented in production", async () => {
  const input = readEstimateRequest({ areas: [area("right-guard")] });
  assert.equal((await createEstimateProvider({ environment: "staging" })(input)).source, "preview");
  await assert.rejects(createEstimateProvider({ environment: "production" })(input));
  await assert.rejects(createEstimateProvider({ serviceUrl: "http://quoting.example", environment: "production" })(input));
  await assert.rejects(createEstimateProvider({ serviceUrl: "https://quoting.example", environment: "production",
    fetch: async () => new Response("oops", { status: 500 }) })(input));
});

test("a panel the photos don't show never gets a price, and the other panels keep theirs", async () => {
  const sent = [];
  const requestEstimate = createEstimateProvider({ serviceUrl: "https://quotes.example", serviceKey: "k".repeat(24), environment: "production", fetch: async (_url, { body }) => {
    const { areas } = JSON.parse(body); sent.push(areas);
    return Response.json({ status: "estimated", currency: "AUD", low_cents: 45000, high_cents: 52000, pricing_version: "v1",
      lines: areas.map(({ panel }) => ({ panel, label: panel, low_cents: 45000, high_cents: 52000 })) });
  } });
  const ask = areas => requestEstimate(readEstimateRequest({ areas }));

  const alone = await ask([area("boot", { unclear: true })]);
  assert.deepEqual([alone.status, alone.low_cents, alone.high_cents, sent.length], ["needs_review", null, null, 0]);
  assert.deepEqual([alone.lines[0].panel, alone.lines[0].low_cents], ["boot", null]);
  assert.match(alone.lines[0].note, /technician will price it/);
  assert.equal(customerEstimate(alone).low_cents, null);
  assert.equal(readJobEstimate(alone).status, "needs_review");

  const mixed = await ask([area("boot", { unclear: true }), area("right-guard")]);
  assert.deepEqual([mixed.status, mixed.low_cents, mixed.high_cents], ["needs_review", 45000, 52000]);
  assert.deepEqual(mixed.lines.map(line => [line.panel, line.low_cents]), [["right-guard", 45000], ["boot", null]]);
  assert.deepEqual(sent[0].map(({ panel }) => panel), ["right-guard"]);

  const usual = await ask([area("right-guard")]);
  assert.equal(usual.status, "estimated");
  assert.ok(!("unclear" in readEstimateRequest({ areas: [area("boot", { unclear: "yes" })] }).areas[0]));
});
