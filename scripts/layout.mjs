import { chromium } from "playwright";
import { strict as assert } from "node:assert";
const b = await chromium.launch({ executablePath: process.env.CHROME });
const origin = process.env.ORIGIN || "http://127.0.0.1:3147";
const offline = process.argv.includes("--offline");
const errors = [];

// Made-up prices for the offline check. The oracle never prices MATIC, so the
// website must leave it out.
const tickers =
  "BTC ETH XLM SOL XRP ADA AVAX DOT LINK ATOM UNI DAI USDC USDT EURC EUR GBP CHF CAD MXN ARS BRL THB XAU".split(
    " ",
  );
function prices() {
  const time = Date.now();
  const each = (value) =>
    Object.fromEntries(tickers.map((ticker, i) => [ticker, value(i)]));
  return {
    series: each((i) =>
      Array.from({ length: 289 }, (_, n) => [
        time - (288 - n) * 300_000,
        (i ? 1 + i * 3 : 45_000) * (1 + Math.sin(n / 20 + i) / 50),
      ]),
    ),
    volatility: each(() => ({ recent: 0.5, typical: 0.6 })),
  };
}
let feed = true;
try {
  const page = await b.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  if (offline) {
    await page.route(origin + "/api/markets", (route) =>
      route.fulfill(
        feed
          ? { json: prices() }
          : { status: 503, json: { error: "Oracle unavailable" } },
      ),
    );
    for (const host of ["soroban-testnet", "horizon-testnet"])
      await page.route(`https://${host}.stellar.org/**`, (route) =>
        route.abort(),
      );
  }
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 100)));
  page.on("response", (r) => {
    if (offline && r.url() === origin + "/api/markets" && r.status() === 503)
      return;
    if (r.status() >= 400) errors.push(r.status() + " " + r.url());
  });
  await page.goto(origin);
  await page.waitForSelector(".intro");
  await page
    .waitForFunction(
      () =>
        document
          .querySelector(".preview .listing .last small")
          ?.textContent.includes("%"),
      {},
      { timeout: 22000 },
    )
    .catch(() => {
      throw Error(
        "No live BTC price. Check /api/markets or run node scripts/layout.mjs --offline.",
      );
    });
  async function sizes() {
    for (const width of [
      320, 360, 375, 390, 414, 480, 585, 700, 768, 825, 900, 980, 1024, 1100,
      1280, 1440, 1600,
    ]) {
      await page.setViewportSize({ width, height: 850 });
      await page.waitForTimeout(80);
      const r = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        overflow: [
          ...document.querySelectorAll("h1,h2,button,.listing,.headerInner"),
        ]
          .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 3)
          .map((e) => e.className + ": " + (e.scrollWidth - e.clientWidth)),
      }));
      if (r.width > width || r.overflow.length)
        errors.push({ url: page.url(), width, ...r });
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }
  // The disclosed trade must say whether it was read live or from a copy.
  await page
    .getByText(offline ? /a saved copy of/ : /just read the transaction from/)
    .waitFor({ timeout: 20000 });
  const click = async (name) =>
    page
      .getByRole("button", { name, exact: true })
      .first()
      .click({ timeout: 4000 });
  await click("Toggle light and dark mode");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  await click("Toggle light and dark mode");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await sizes();
  // Both ends of the payoff: the whole premium lost, or the cap reached.
  const net = page.locator(".demoNumbers div b");
  const term = async (name) =>
    page
      .locator(".exampleTerms div", { hasText: name })
      .locator("dd")
      .textContent();
  for (const [direction, lose, win] of [
    ["Call", "0", "1"],
    ["Put", "1", "0"],
  ]) {
    await click(direction);
    await page.locator("#examplePrice").fill(lose);
    assert.equal(await net.textContent(), "−" + (await term("Premium")));
    await page.locator("#examplePrice").fill(win);
    assert.match(await net.textContent(), /^\+\$/);
  }
  await click("Call");
  await click("Toggle navigation");
  await page.locator("nav").getByText("FAQ").click();
  await page.waitForTimeout(700);
  await page.locator("#faq details summary").first().click();
  assert.equal(await page.locator("details[open]").count(), 1);
  await click("Launch app");
  await page.waitForSelector(".directory:not(.preview)");
  assert.equal(page.url(), origin + "/market");
  const nav = await page.locator(".appnav").boundingBox();
  assert(nav && nav.y > 700, "Mobile navigation should sit below the content");
  const logos = page.locator(".directory button.listing .coin use");
  const count = await logos.count();
  assert(offline ? count === tickers.length : count >= 20, String(count));
  assert.equal(
    await logos.evaluateAll(
      (items) => new Set(items.map((x) => x.getAttribute("href"))).size,
    ),
    count,
  );
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll(".listing .coin use")).every(
      (el) => el.getBBox().width > 0,
    ),
  );
  await sizes();
  await click("Forex");
  await page.locator("input[type=search]").fill("euro");
  await page.locator("select").selectOption({ label: "Top gainers" });
  assert(
    await page
      .locator(".assetName")
      .first()
      .innerText()
      .then((s) => s.includes("EUR")),
  );
  await page.locator("button.listing").first().click();
  assert.equal(page.url(), origin + "/market#trade");
  await click("Put");
  assert(await page.locator(".bear").count());
  await click("Sell");
  await click("Buy");
  await sizes();
  await page.goBack();
  await page.waitForTimeout(250);
  assert(await page.locator(".directory").isVisible());
  await click("Portfolio");
  await sizes();
  await click("Quotes");
  await sizes();
  await click("Vault");
  await sizes();
  await click("Connect wallet");
  assert(await page.locator("input[type=password]").isVisible());
  await page.keyboard.press("Escape");
  await click("Option home");
  assert.equal(page.url(), origin + "/");
  await click("Start trading");
  assert.equal(page.url(), origin + "/market#trade");
  await click("Option home");
  await page.locator(".preview input[type=search]").fill("stellar");
  await click("Preview XLM/USD");
  await click("Edit XLM trade");
  assert((await page.locator(".ticker").innerText()).includes("XLM"));
  await page.goto(origin + "/market");
  await page.waitForSelector(".feed .live");
  if (offline) {
    // Without a feed there are no prices to show and nothing to trade.
    feed = false;
    await page.reload();
    await page.getByText(/Live prices are unavailable/).waitFor();
    assert.equal(await page.locator("button.listing").count(), 0);
    await sizes();
    await page.goto(origin + "/market#trade");
    const unavailable = page.getByRole("button", {
      name: "Live prices unavailable",
    });
    await unavailable.waitFor({ timeout: 4000 });
    assert(await unavailable.isDisabled());
    await sizes();
    await page.goto(origin);
    await page.getByText(/Live prices are unavailable right now/).waitFor();
    await sizes();

    // Changing sides before the first price must not suppress the initial strike.
    feed = true;
    let resume;
    const pending = new Promise((resolve) => {
      resume = resolve;
    });
    await page.route(
      origin + "/api/markets",
      async (route) => {
        await pending;
        await route.fallback();
      },
      { times: 1 },
    );
    await page.goto(origin + "/market#trade", {
      waitUntil: "domcontentloaded",
    });
    await click("Sell");
    resume();
    await page.waitForFunction(
      () => Number(document.querySelector("#strike")?.value) > 0,
    );
    assert.equal(
      await page
        .getByRole("button", { name: "Sell", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
  }
  console.log(
    offline ? "Offline layout checks" : "Live layout checks",
    "– routing, menu, FAQ, feed, filters, chart, wallet, viewports",
    errors,
  );
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
