import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const offline = process.argv.includes("--offline");
const provision = offline
  ? (await import("./browser-fixture.ts")).offlineLedger()
  : undefined;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const origin = process.env.ORIGIN || "http://127.0.0.1:3147";
const click = (p, name) =>
  p.getByRole("button", { name, exact: true }).last().click();
const wait = async (p) => {
  await p.waitForTimeout(500);
  await p
    .locator(".notice svg.animate-spin")
    .waitFor({ state: "hidden", timeout: 90000 });
  if (await p.locator(".notice.error").count())
    throw Error(await p.locator(".notice.error").innerText());
};
async function login() {
  const c = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const p = await c.newPage();
  p.on("pageerror", (e) => console.log(e.message.slice(0, 200)));
  p.on("requestfailed", (r) =>
    console.log("network", new URL(r.url()).host, r.failure()),
  );
  const pass = randomUUID();
  const fixture = await provision?.(p, origin, pass);
  await p.goto(origin);
  await p.locator("header").getByRole("button", { name: "Launch app" }).click();
  await click(p, "Connect wallet");
  if (fixture) {
    await click(p, "Import encrypted backup");
    await p.locator("input[type=password]").fill(pass);
    await p.locator("input[type=file]").setInputFiles(fixture);
    await click(p, "Restore vault");
  } else {
    await p.locator("input[type=password]").fill(pass);
    await click(p, "Create local Testnet wallet");
    await wait(p);
    console.log("Created wallet");
    await click(p, "Claim 10,000 test USD");
    await wait(p);
    await click(p, "Shield funds");
  }
  await wait(p);
  assert(await p.getByText("Withdraw", { exact: true }).isVisible());
  console.log("Shielded");
  const download = p.waitForEvent("download");
  await click(p, "Encrypted backup");
  const backup = await download;
  await wait(p);
  await click(p, "Lock vault");
  await click(p, "Connect wallet");
  await click(p, "Import encrypted backup");
  await p.locator("input[type=password]").fill(pass);
  await p.locator("input[type=file]").setInputFiles(await backup.path());
  p.once("dialog", (d) => d.accept());
  await click(p, "Restore vault");
  await wait(p);
  assert(await p.getByText("Withdraw", { exact: true }).isVisible());
  console.log("Restored");
  return { page: p, pass };
}
async function relay(a, b) {
  await a.bringToFront();
  await click(a, "Copy code");
  const code = await a.evaluate(() => navigator.clipboard.readText());
  await b.bringToFront();
  await click(b, "Private Quotes");
  await b.locator("textarea").fill(code);
  await click(b, "Open code");
  await wait(b);
}
try {
  const buyer = await login();
  const seller = await login();
  const a = buyer.page;
  const b = seller.page;
  await a.bringToFront();
  await click(a, "Trade");
  await click(a, "Request private quote");
  await wait(a);
  await relay(a, b);
  const start = Date.now();
  await click(b, "Send private offer");
  await wait(b);
  console.log("Proved seller funding + sync in", Date.now() - start);
  await relay(b, a);
  await a.getByText(/Accept and pay/).click();
  await wait(a);
  console.log("Opened", await a.locator(".screen h2").first().textContent());
  await b.bringToFront();
  await click(b, "Portfolio");
  await click(b, "Sync");
  await wait(b);
  assert(await b.getByText(/remaining/).isVisible());
  assert(await a.getByText(/remaining/).isVisible());
  if (offline) {
    // Force a fresh in-memory session. Both saved deals must survive a restart.
    for (const { page, pass } of [buyer, seller]) {
      await page.bringToFront();
      await page.reload();
      await page
        .locator(".screen")
        .getByRole("button", { name: "Connect wallet" })
        .click();
      await page.locator("input[type=password]").fill(pass);
      await click(page, "Unlock");
      await wait(page);
      await page.getByText(/remaining/).waitFor();
    }
  }
  console.log(
    offline ? "PASS · offline browser trade with simulated ledger" : "PASS",
  );
} finally {
  await browser.close();
}
