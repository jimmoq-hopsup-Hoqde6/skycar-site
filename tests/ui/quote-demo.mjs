// Investor demo journey on the built app: sample photo, estimate, sample offers, booking and bill.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const playwright = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const chromium = playwright.chromium ?? playwright.default?.chromium;
const shots = process.env.QUOTE_DEMO_SHOTS;

async function serve(port, environment) {
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "-p", String(port)], { stdio: "ignore", env: { ...process.env, SKYCAR_ENV: environment } });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(origin)).ok) return { server, origin }; } catch {} await new Promise(resolve => setTimeout(resolve, 200)); }
  server.kill(); throw new Error("server not ready");
}

const demo = await serve(3287, "demo"), production = await serve(3288, "production");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
try {
  for (const [name, viewport] of [["phone", { width: 390, height: 844 }], ["computer", { width: 1366, height: 768 }]]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    await context.route("https://skycar.au/**", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>' }));
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(10000);
    page.on("pageerror", error => errors.push(error.message));
    const shot = async label => {
      if (shots) await page.screenshot({ path: `${shots}/${name}-${label}.png`, fullPage: true });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${label} fits the screen`);
    };
    const heading = text => page.getByRole("heading", { level: 1, name: text }).waitFor();

    await page.goto(demo.origin); await page.getByRole("link", { name: "See a real repair" }).waitFor(); await shot("home");
    await page.getByRole("link", { name: "Get a price estimate" }).click();
    await heading("Where’s the damage?"); await shot("start");

    // Every vehicle type can be tapped on the picture itself.
    for (const vehicle of ["Sedan", "Hatchback", "SUV", "Ute", "Van"]) {
      await page.getByRole("button", { name: vehicle, exact: true }).click();
      await page.getByRole("button", { name: "Left side", exact: true }).click();
      await page.waitForTimeout(350);
      const spot = await page.locator('[data-key="left-front-door"]').evaluate(path => { const box = path.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height * 0.6]; });
      await page.mouse.click(...spot);
      await page.getByRole("button", { name: /^Left front door, Add photo/ }).waitFor();
      await shot(`vehicle-${vehicle}`);
      await page.getByRole("button", { name: /^Remove Left front door/ }).click();
    }

    await page.getByRole("button", { name: "No photo handy? Try a sample" }).click(); await shot("sample");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("The price doesn’t use your photos yet.").waitFor(); await shot("scan");
    await heading("Your repair estimate"); await shot("estimate");

    // Back goes one step, keeps the damage, and forward steps still work afterwards.
    await page.goBack(); await heading("Where’s the damage?");
    await page.getByRole("button", { name: /^Front right bumper corner, ✓ 1 photo/ }).waitFor();
    await page.getByRole("button", { name: "Continue" }).click(); await heading("Your repair estimate");
    await page.getByRole("button", { name: "See sample technician offers" }).click();
    await heading("Choose your technician");
    assert.equal(await page.getByText("Sample", { exact: true }).count(), 3); await shot("offers");
    await page.getByRole("button", { name: "Choose Jamie" }).click(); await heading("When suits you?");
    await page.goBack(); await heading("Choose your technician");
    await page.getByRole("button", { name: "Choose Jamie" }).click();
    const review = page.getByRole("button", { name: "Review booking" });
    assert.ok(await review.isDisabled());
    await page.getByRole("button", { name: /Choose a date and time/ }).click();
    await page.getByRole("button", { name: "10:30 am" }).click(); await shot("time");
    await review.click(); await heading("Check your booking"); await shot("review");
    await page.getByRole("button", { name: "Confirm sample booking" }).click(); await heading("Booking confirmed"); await shot("booked");
    await page.getByRole("button", { name: "Skip to the finished job" }).click();
    await page.getByRole("button", { name: "Report a problem" }).click(); await shot("check");
    await page.getByRole("button", { name: "I’m happy with the repair" }).click(); await heading("Repair complete"); await shot("bill");
    await page.getByRole("button", { name: "See it in an example Garage" }).click(); await heading("Example Garage"); await shot("garage");
    await page.getByRole("button", { name: "Start again" }).click(); await heading("Where’s the damage?");
    await page.getByRole("button", { name: "No photo handy? Try a sample" }).waitFor();

    // A bumper dent keeps moving.
    await page.getByRole("button", { name: "No photo handy? Try a sample" }).click();
    await page.getByLabel("Damage type").selectOption("dent");
    await page.getByRole("button", { name: "Continue" }).click(); await heading("Your repair estimate");
    await page.getByRole("button", { name: "Send to technicians" }).waitFor();

    await page.goto(`${demo.origin}/care/example`); await heading("A real repair, start to finish");
    await page.getByRole("button", { name: /Repaint the guard/ }).click(); await page.waitForTimeout(300); await shot("example");
    await page.getByRole("button", { name: "See sample technician offers" }).click();
    assert.equal(await page.getByText("A$750", { exact: true }).count(), 4);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // None of the sample content is available in production.
  const page = await browser.newPage();
  assert.equal((await page.goto(`${production.origin}/care/example`)).status(), 404);
  await page.goto(`${production.origin}/care/quote`);
  await page.getByRole("heading", { name: "Where’s the damage?" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /Try a sample/ }).count(), 0);
  console.log("Quote demo journey passed");
} finally { await browser.close(); demo.server.kill(); production.server.kill(); }
