import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { VIEWS, isPart } from "../../src/domain/quoting/panels.ts";
import { VEHICLES, shapePlacement, vehiclePicture, vehicleShapes, vehicleWording } from "../../src/domain/quoting/vehicles.ts";
import { firstDemoDate, repairExampleJob, repairPhotoBase, sampleOffers } from "../../src/domain/quoting/demo.ts";
import { previewEstimate, readEstimateRequest } from "../../src/domain/quoting/estimate.ts";

test("every vehicle has a picture and known, tappable panels in each view", () => {
  for (const vehicle of VEHICLES) for (const view of VIEWS) {
    assert.ok(existsSync(`public${vehiclePicture(vehicle, view)}`), `${vehicle} ${view} picture`);
    assert.ok(existsSync(`public${vehiclePicture(vehicle, view).replace(".webp", "-paint.webp")}`), `${vehicle} ${view} colour layer`);
  for (const file of ["-cut", "-cut-paint"]) assert.ok(existsSync(`public${vehiclePicture(vehicle, "right").replace(".webp", `${file}.webp`)}`), `${vehicle} ${file} for the Skycar garage`);
    const shapes = vehicleShapes(vehicle, view);
    assert.ok(shapes.length > 5, `${vehicle} ${view}`);
    for (const shape of shapes) assert.ok(isPart(shape.key), `${vehicle} ${view} ${shape.key}`);
    assert.ok(shapePlacement(vehicle, view).scale > 0);
  }
  assert.ok(vehicleShapes("ute", "left").some(shape => shape.key === "left-front-door"));
  assert.ok(!vehicleShapes("ute", "left").some(shape => shape.key.startsWith("right-")));
});

test("utes and vans name their own panels; other cars are unchanged", () => {
  assert.equal(vehicleWording("ute", "Left rear quarter panel"), "Left tub side");
  assert.equal(vehicleWording("ute", "Boot lid"), "Tailgate");
  assert.equal(vehicleWording("van", "Left rear quarter panel"), "Left rear side panel");
  assert.equal(vehicleWording("van", "Left rear door handle"), "Left sliding door handle");
  assert.equal(vehicleWording("van", "Boot lid"), "Rear doors");
  assert.equal(vehicleWording("sedan", "Boot lid"), "Boot lid");
});

test("sample offers stay inside the estimate and give a reason", () => {
  const offers = sampleOffers({ low_cents: 53130, high_cents: 69575 });
  assert.equal(offers.length, 3);
  for (const offer of offers) { assert.ok(offer.cents >= 53130 && offer.cents <= 69575); assert.ok(offer.reason && offer.available); }
  assert.ok(offers[0].cents < offers[1].cents && offers[1].cents < offers[2].cents);
  assert.deepEqual(sampleOffers({ low_cents: 45000, high_cents: 45000 }).map(o => o.cents), [45000, 45000, 45000]);
});

test("a job with no estimate still gets offers, marked as sample figures", () => {
  for (const offer of sampleOffers({ low_cents: null, high_cents: null })) assert.match(offer.reason, /Sample figure only/);
});

test("a bumper dent gets an estimate rather than a dead end", () => {
  for (const damage of ["dent", "unsure"]) {
    const estimate = previewEstimate(readEstimateRequest({ areas: [{ panel: "front-right-bumper", parts: ["front-right-bumper"], damage, photos: 1 }] }));
    assert.equal(estimate.status, "estimated");
  }
});

test("the real repair example adds up to Marcel's three prices", () => {
  assert.deepEqual(["bumper", "brush", "paint"].map(choice => repairExampleJob(choice).low_cents), [45000, 50000, 75000]);
});

test("repair photos only load over HTTPS and the first date is tomorrow in Adelaide", () => {
  assert.equal(repairPhotoBase(""), "https://skycar.au");
  assert.equal(repairPhotoBase("https://photos.example/demo/"), "https://photos.example/demo");
  assert.equal(repairPhotoBase("http://photos.example"), null);
  assert.equal(repairPhotoBase("not a url"), null);
  assert.equal(firstDemoDate(new Date("2026-12-31T14:00:00Z")), "2027-01-02"); // already 1 January in Adelaide
});
