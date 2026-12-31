import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

// Two people and the dealers trade through the real website. With --offline the
// network is simulated and time can jump to expiry.
const offline = process.argv.includes("--offline");
const network = offline
  ? (await import("./browser-fixture.ts")).offlineNetwork()
  : undefined;
await network?.maintain(3);
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const origin = process.env.ORIGIN || "http://127.0.0.1:3147";
const started = performance.now();
const log = (...message) =>
  console.log(
    ((performance.now() - started) / 1000).toFixed(1).padStart(6),
    ...message,
  );

const button = (page, name) => page.getByRole("button", { name, exact: true });
const click = (page, name) => button(page, name).last().click();
async function wait(page) {
  await page.waitForTimeout(500);
  await page
    .locator(".notice svg.animate-spin")
    .waitFor({ state: "hidden", timeout: 120000 });
  if (await page.locator(".notice.error").count())
    throw Error(await page.locator(".notice.error").innerText());
}
const dollars = async (page, index) =>
  Number(
    (await page.locator(".columns h1").nth(index).innerText()).replace(
      /[^\d.]/g,
      "",
    ),
  );
const PUBLIC = 0;
const PRIVATE = 1;

async function login(name) {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(e.message.slice(0, 200)));
  page.on("requestfailed", (r) =>
    console.log("network", new URL(r.url()).host, r.failure()),
  );
  const pass = randomUUID();
  await network?.connect(page, origin);
  await page.goto(origin);
  await page
    .locator("header")
    .getByRole("button", { name: "Launch app" })
    .click();
  await click(page, "Connect wallet");
  // This browser has no wallet extension. Connecting must say so, not hang.
  await page.locator("input[type=password]").fill(pass);
  const wallets = page.getByRole("combobox", { name: /Stellar wallet/ });
  for (const name of ["Varial", "Rabet", "Hana", "Scopuly"]) {
    await wallets.selectOption(name);
    await click(page, "Connect " + name);
    await page
      .getByText(name + " not found", { exact: false })
      .waitFor({ timeout: 10000 });
  }
  await click(page, "Create local wallet");
  await wait(page);
  await click(page, "Vault");
  assert.equal(await dollars(page, PRIVATE), 1000);
  assert((await dollars(page, PUBLIC)) > 0);
  log(name, "has a funded wallet");

  const download = page.waitForEvent("download");
  await click(page, "Encrypted backup");
  const backup = await download;
  await wait(page);
  await click(page, "Lock vault");
  await click(page, "Connect wallet");
  await click(page, "Import encrypted backup");
  await page.locator("input[type=password]").fill(pass);
  await page.locator("input[type=file]").setInputFiles(await backup.path());
  page.once("dialog", (d) => d.accept());
  await click(page, "Restore vault");
  await wait(page);
  await click(page, "Vault");
  assert.equal(await dollars(page, PRIVATE), 1000);
  log(name, "restored a backup");
  return { page, pass };
}

// Copy the newest code from one person to the other.
async function pass(from, to) {
  await from.bringToFront();
  await button(from, "Copy code").first().click();
  const code = await from.evaluate(() => navigator.clipboard.readText());
  await to.bringToFront();
  await click(to, "Private Quotes");
  await to.locator("textarea").fill(code);
  await click(to, "Open code");
  await wait(to);
}
async function askDealers(page) {
  await click(page, "Trade");
  await click(page, "Dealers");
  const asked = Date.now();
  await click(page, "Get firm quotes");
  await page.getByText(/This price is firm for/).waitFor({ timeout: 60000 });
  const quotes = await page.locator(".answers label").allInnerTexts();
  log(
    `${quotes.length} firm quotes in ${Date.now() - asked} ms:`,
    quotes.map((text) => text.replace(/\s+/g, " ")).join(" | "),
  );
  assert(quotes[0].includes("Best price") || quotes.length === 1);
  return quotes;
}
const positions = (page, text) => page.locator(".position", { hasText: text });

try {
  const [alice, bob] = await Promise.all([login("Alice"), login("Bob")]);
  const a = alice.page;
  const b = bob.page;

  // Trade with somebody by exchanging codes.
  await a.bringToFront();
  await click(a, "Trade");
  await click(a, "Someone I know");
  await click(a, "Request private quote");
  await wait(a);
  await pass(a, b);
  await click(b, "Send private offer");
  await wait(b);
  await pass(b, a);
  await a.getByText(/Accept and pay/).click();
  await wait(a);
  await b.bringToFront();
  await click(b, "Portfolio");
  await click(b, "Sync");
  await wait(b);
  assert(await b.getByText(/remaining/).isVisible());
  assert(await a.getByText(/remaining/).isVisible());
  log("Alice bought an option from Bob");

  // Every dealer quotes, and the best price comes first.
  await a.bringToFront();
  const quotes = await askDealers(a);
  if (offline) assert.equal(quotes.length, 2);
  await a.getByText(/Accept and pay/).click();
  await wait(a);
  assert.equal(await a.getByText(/remaining/).count(), 2);
  await button(a, "What the chain sees").first().click();
  await a.getByText(/commits to exactly these terms/).waitFor();
  assert.equal(await a.getByText("Not published").count(), 6);
  log("Alice bought from a dealer and checked the public transaction");

  // Sell an option to a dealer, then leave the position before expiry.
  await click(a, "Trade");
  await click(a, "Sell");
  await askDealers(a);
  await a.getByText(/Accept and lock/).click();
  await wait(a);
  assert.equal(await positions(a, "Seller").count(), 1);
  log("Alice sold an option to a dealer");
  await positions(a, "Seller")
    .getByRole("button", { name: "Leave early" })
    .click();
  await a.getByText(/This price is firm for/).waitFor({ timeout: 60000 });
  await a.getByText(/Accept and receive/).click();
  await wait(a);
  assert.equal(await a.getByText("Closed early").count(), 1);
  log("Alice left that position early");

  // Take part of the money out and keep the rest private.
  await click(a, "Vault");
  const before = [await dollars(a, PUBLIC), await dollars(a, PRIVATE)];
  await a.getByLabel("Withdraw USDC").fill("50");
  await click(a, "Withdraw");
  await wait(a);
  assert.equal(
    (await dollars(a, PRIVATE)).toFixed(2),
    (before[1] - 50).toFixed(2),
  );
  log("Alice withdrew $50 and kept", await dollars(a, PRIVATE));

  if (network) {
    // Jump past every expiry. The dealers settle their own trades.
    const jump = 900_000;
    const real = Date.now;
    Date.now = () => real() + jump;
    for (const page of [a, b]) await page.clock.setSystemTime(Date.now());
    await network.maintain();
    await b.bringToFront();
    await click(b, "Portfolio");
    await b
      .getByText("Ready to settle")
      .or(b.getByText("Settled"))
      .first()
      .waitFor();
    await click(b, "Settle privately");
    await wait(b);
    await b.getByText(/You received/).waitFor();
    log("Bob settled at expiry");
    await a.bringToFront();
    await click(a, "Portfolio");
    await click(a, "Sync");
    await wait(a);
    assert.equal(await a.getByText(/^Settled$/).count(), 2);
    log("Alice sees both settlements");

    // Force a fresh in-memory session. Saved deals must survive a restart.
    for (const { page, pass } of [alice, bob]) {
      await page.bringToFront();
      await page.reload();
      await page
        .locator(".screen")
        .getByRole("button", { name: "Connect wallet" })
        .click();
      await page.locator("input[type=password]").fill(pass);
      await click(page, "Unlock");
      await wait(page);
      await page
        .getByText(/^Settled$/)
        .first()
        .waitFor();
    }
    log("Both vaults open again after a restart");
  }
  console.log(
    offline ? "PASS · offline browser trades on a simulated network" : "PASS",
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  for (const [index, context] of browser.contexts().entries())
    for (const page of context.pages())
      await page
        .screenshot({ path: `build/browser-${index}.png`, fullPage: true })
        .catch(() => {});
} finally {
  await browser.close();
  // The dealers' proof workers would keep the process alive.
  process.exit();
}
