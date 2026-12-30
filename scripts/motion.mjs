import { chromium } from "playwright";
import { strict as assert } from "node:assert";

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const origin = process.env.ORIGIN || "http://127.0.0.1:3147";
const p = await browser.newPage({
  viewport: { width: 1280, height: 850 },
  reducedMotion: "no-preference",
});
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
// Sample the actual artwork only. Feed updates and wallet state cannot change
// these pixels, so the checks don't need a live oracle or a funded account.
async function compare(selector, moving) {
  const art = p.locator(selector);
  await art.scrollIntoViewIfNeeded();
  await p.waitForTimeout(200);
  const read = () =>
    art.evaluate((el) =>
      el instanceof HTMLCanvasElement
        ? el.toDataURL()
        : Array.from(
            el.querySelectorAll(".block,.glint"),
            (g) => getComputedStyle(g).transform,
          ).join(),
    );
  const before = await read();
  await p.waitForTimeout(430);
  assert.equal(
    before !== (await read()),
    moving,
    selector + (moving ? " should move" : " should stay still"),
  );
}
const toggle = async (name) =>
  p.locator("header").getByRole("button", { name, exact: true }).click();
try {
  await p.goto(origin);
  await p.waitForSelector(".prismArt canvas[data-ready]");
  await compare(".prismArt canvas", true);
  await compare(".stepsArt", true);
  await compare(".privacyArt", true);
  await toggle("Pause animations");
  await compare(".privacyArt", false);
  await compare(".stepsArt", false);
  await toggle("Launch app");
  await p.waitForSelector(".marketMast");
  // The button restores its saved state just after the page appears.
  await p
    .getByRole("button", { name: "Resume animations" })
    .waitFor({ timeout: 4000 });
  await p.reload();
  await p.waitForSelector(".marketMast");
  await compare(".prismArt canvas", false);
  await toggle("Resume animations");
  await compare(".prismArt canvas", true);
  await p.setViewportSize({ width: 390, height: 844 });
  await toggle("Option home");
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.locator(".motionToggle").waitFor({ state: "hidden", timeout: 4000 });
  await compare(".prismArt canvas", false);
  await compare(".stepsArt", false);
  await compare(".privacyArt", false);
  await p.emulateMedia({ reducedMotion: "no-preference" });
  await compare(".privacyArt", true);
  assert.deepEqual(errors, []);
  console.log(
    "PASS – hero, steps, privacy loop, market, pause, persistence and reduced motion",
  );
} finally {
  await browser.close();
}
