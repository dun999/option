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

  const balance = async (index) =>
    Number(
      (await page.locator(".columns h1").nth(index).innerText()).replace(
        /[^\d.]/g,
        "",
      ),
    );
  await page.getByLabel("XLM to exchange").fill("1000");
  await answer(() => click("Exchange"), CANCEL);
  await refused("rejected");
  console.log("Declined signature reported");
  await answer(() => click("Exchange"), SIGN);
  await done();
  assert((await balance(0)) > 0);
  console.log("Exchanged XLM for USDC");
  await page.getByLabel("Deposit USDC").fill("500");
  await answer(() => click("Deposit"), SIGN);
  await done();
  assert.equal(await balance(1), 500);
  console.log("Deposited $500");

  // From here the fee sponsor sends everything, so the wallet stays closed.
  await click("Trade");
  await click("Get firm quotes");
  await page.getByText(/This price is firm for/).waitFor({ timeout: 60_000 });
  await page.getByText(/Accept and pay/).click();
  await done();
  await page.getByText(/remaining/).waitFor();
  console.log("Opened a trade with a dealer");

  await click("Vault");
  const [held, kept] = [await balance(0), await balance(1)];
  await page.getByLabel("Withdraw USDC").fill("100");
  await click("Withdraw");
  await done();
  assert.equal(((await balance(0)) - held).toFixed(2), "100.00");
  assert.equal((kept - (await balance(1))).toFixed(2), "100.00");
  console.log("PASS · Varial signed and $100 returned to its account");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await context.close();
  process.exit();
}
