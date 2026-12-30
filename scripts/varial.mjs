import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

// Trade on Testnet with the real Varial extension. A person creates the wallet
// in the window, because this script never handles its password. VARIAL is the
// unpacked extension. The browser profile is new, so no other vault is at risk.
const { VARIAL, ORIGIN = "http://127.0.0.1:3147" } = process.env;
if (!VARIAL)
  throw Error("Set VARIAL to the folder of an unpacked Varial extension.");
const SETUP_MS = 10 * 60_000;

const profile = await mkdtemp(join(tmpdir(), "option-varial-"));
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: false,
  args: [`--disable-extensions-except=${VARIAL}`, `--load-extension=${VARIAL}`],
});
context.setDefaultTimeout(20_000);
const page = await context.newPage();
const click = (name) =>
  page.getByRole("button", { name, exact: true }).last().click();
const refused = (reason) =>
  page.locator(".notice.error", { hasText: reason }).waitFor();
async function done() {
  await page.waitForTimeout(500);
  await page
    .locator(".notice svg.animate-spin")
    .waitFor({ state: "hidden", timeout: 90_000 });
  const error = page.locator(".notice.error");
  if (await error.count()) throw Error(await error.innerText());
}

// Start an action in the app, then answer the wallet window that it opens.
async function answer(start, button) {
  const [popup] = await Promise.all([context.waitForEvent("page"), start()]);
  await popup.locator(button).click();
}
const CONNECT = "[data-testid=grant-access-connect-button]";
const SIGN = "[data-testid=sign-transaction-sign]";
const CANCEL = "button:has-text('Cancel')";

try {
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const wallet = await context.newPage();
  await wallet.goto(new URL("index.html", worker.url()).href);
  console.log("In the window: create a wallet, use Test Net and fund it.");
  await wallet
    .locator("[data-testid=account-view]:not(:has([data-testid=not-funded]))")
    .waitFor({ timeout: SETUP_MS });
  await wallet.close();

  await page.goto(ORIGIN + "/market#trade");
  await click("Connect wallet");
  await page.locator("input[type=password]").fill(randomUUID());
  await answer(() => click("Connect Varial"), CANCEL);
  await refused("rejected");
  console.log("Declined connection reported");
  await answer(() => click("Connect Varial"), CONNECT);
  await done();
  await click("Vault");
  const address = await page.locator("code").last().innerText();
  console.log("Connected", address);

  await answer(() => click("Claim 10,000 test USD"), CANCEL);
  await refused("rejected");
  console.log("Declined signature reported");
  await answer(() => click("Claim 10,000 test USD"), SIGN);
  await done();
  await page.getByRole("heading", { name: "$10,000.00" }).waitFor();
  console.log("Claimed test USD");
  await answer(() => click("Shield funds"), SIGN);
  await done();
  assert(await page.getByText("Withdraw", { exact: true }).isVisible());
  console.log("Shielded $1,000");

  await click("Trade");
  await click("Get a firm quote");
  await page.getByText(/This price is firm for/).waitFor({ timeout: 60_000 });
  await page.getByText(/Accept and pay/).click();
  await done();
  await page.getByText(/remaining/).waitFor();
  console.log("Opened a trade with the dealer");

  await click("Vault");
  await click("Withdraw");
  await done();
  console.log("PASS · Varial signed and the change returned to its account");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await context.close();
  process.exit();
}
