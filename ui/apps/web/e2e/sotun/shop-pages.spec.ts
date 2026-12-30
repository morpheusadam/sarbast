import { expect, type Page, test } from "@playwright/test";
import { blockPriceHosts, isPriceHost } from "../market-routes";
import { newClient } from "./seed";

/**
 * Every page on the real server: the menu, each settings page, each report and the first record of each
 * list. A page fails on an error box, a console error, an HTTP error of the API, or an empty list where
 * the company has records.
 */

/** Menu pages; a selector names the records that must be there after the sample shop. */
const SHOP_PAGES: Record<string, string | null> = {
  "/": '[data-testid="shop-counts"]',
  "/dashboard": null,
  "/inbox": null,
  "/smart": null,
  "/sales": '[data-testid="invoice-table"] tbody tr',
  "/sales/new": null,
  "/counter": null,
  "/purchases": '[data-testid="invoice-table"] tbody tr',
  "/purchases/new": null,
  "/expenses": '[data-testid="expense-row"]',
  "/items": '[data-testid="item-table"] tbody tr',
  "/stock": "main tbody tr",
  "/stock/transfers": null,
  "/stock/count": '[data-testid="stockcount-lines"] > li',
  "/warehouses": '[data-testid="warehouse-list"] > *',
  "/prices": null,
  "/labels": null,
  "/order": null,
  "/contacts": '[data-testid="people-table"] tbody tr',
  "/contacts/debts": "main tbody tr",
  "/contacts/follow-ups": null,
  "/portal": null,
  "/messages": null,
  "/money": '[data-testid="money-line"]',
  "/cheques": null,
  "/instalments": null,
  "/bank-rec": null,
  "/cash-count": '[data-testid="cash-box"]',
  "/documents": "main tbody tr",
  "/journal": "main tbody tr",
  "/journal/new": null,
  "/accounts": "main tbody tr",
  "/ledger": null,
  "/opening": null,
  "/close": null,
  "/reports": 'main a[href^="/reports/"]',
  "/settings": 'main a[href^="/settings/"]',
  "/audit": "main tbody tr",
  "/shop-import": null,
  "/import": null,
  "/import-wizard": null,
  "/assistant": null,
  "/help": null,
  "/developer": null,
  "/tax-portal": null,
  "/transfer-reading": null,
};

/** Lists whose first record has a page or panel of its own. */
const FIRST_RECORD = [
  "/sales",
  "/purchases",
  "/expenses",
  "/items",
  "/warehouses",
  "/contacts",
  "/money",
  "/documents",
  "/journal",
  "/accounts",
  "/cheques",
  "/instalments",
  "/audit",
];

const PAGED = [
  "/sales",
  "/purchases",
  "/expenses",
  "/items",
  "/contacts",
  "/money",
  "/documents",
  "/journal",
  "/audit",
];

/** Everything wrong seen since the last look, each said once with the page it happened on. */
function watch(page: Page) {
  const found = new Set<string>();
  let where = "start";
  page.on("pageerror", (e) => found.add(`${where}: crash: ${e.message}`));
  page.on("console", (m) => {
    // the public price and time services are blocked here, and the app lives without them
    const outside = isPriceHost(m.location().url);
    if (m.type() === "error" && !outside) found.add(`${where}: console: ${m.text().slice(0, 300)} ${m.location().url}`);
  });
  page.on("response", async (r) => {
    if (r.status() < 400 || !r.url().includes("/api/")) return;
    const path = new URL(r.url()).pathname.replace(/\/t\/[^/]+/, "");
    found.add(`${where}: HTTP ${r.status()} ${path} ${(await r.text().catch(() => "")).slice(0, 200)}`);
  });
  const pending = new Set<object>();
  page.on("request", (r) => {
    if (r.url().includes("/api/")) pending.add(r);
  });
  page.on("requestfinished", (r) => pending.delete(r));
  page.on("requestfailed", (r) => pending.delete(r));
  return {
    found,
    at: (name: string) => {
      where = name;
    },
    /** Waits for the page to settle, then looks for an error box or an error page. */
    async settle() {
      await page
        .locator("main h1, main h2")
        .first()
        .waitFor({ timeout: 30_000 })
        .catch(() => {});
      // quiet for a moment: the calls of this page have been answered
      for (let quiet = 0, n = 0; quiet < 3 && n < 100; n++) {
        await page.waitForTimeout(100);
        quiet = pending.size === 0 ? quiet + 1 : 0;
      }
      await expect(page.locator('main [aria-busy="true"]'))
        .toHaveCount(0, { timeout: 15_000 })
        .catch(() => found.add(`${where}: still loading`));
      // the old-backup box is a reminder to a new company, not a failure
      const boxes = page.locator('main [role="alert"]:visible:not([data-testid="backup-old"])');
      for (const box of await boxes.allInnerTexts())
        found.add(`${where}: error box: ${box.replace(/\s+/g, " ").slice(0, 200)}`);
      if (!(await page.locator("main h1, main h2").count())) found.add(`${where}: no heading`);
    },
  };
}

/** Moves inside the running app, as a click on a link does; the first page is a real load. */
async function open(page: Page, seen: ReturnType<typeof watch>, path: string) {
  seen.at(path);
  if (page.url() === "about:blank") await page.goto(path);
  else
    await page.evaluate((to) => {
      history.pushState({}, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  await seen.settle();
}

async function walk(page: Page, seen: ReturnType<typeof watch>, pages: Record<string, string | null>) {
  for (const [path, records] of Object.entries(pages)) {
    await open(page, seen, path);
    if (records)
      await expect(
        page
          .locator(records)
          .filter({ hasNot: page.locator("td[colspan]") })
          .first(),
      )
        .toBeVisible({ timeout: 10_000 })
        .catch(() => seen.found.add(`${path}: empty list`));
  }
  // every settings page and every report, as their own lists name them
  for (const list of ["/settings", "/reports"]) {
    await open(page, seen, list);
    const links = await page
      .locator(`main a[href^="${list}/"]`)
      .evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("href") ?? ""))]);
    expect(links.length, list).toBeGreaterThan(5);
    for (const path of links) await open(page, seen, path);
  }
}

async function company(page: Page, edition: Record<string, unknown>, name: string) {
  const headers = newClient();
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const api = page.context().request;
  const signup = await api.post("/api/v1/auth/signup", {
    headers,
    data: { email: `${name}-${tag}@example.test`, password: `Pw-${tag}-pages`, display_name: "Owner" },
  });
  expect(signup.ok(), await signup.text()).toBe(true);
  const slug = `${name}-${tag}`;
  expect((await api.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const setup = await api.post(`/api/v1/t/${slug}/cap/sb_setup.setup.complete`, {
    headers,
    data: {
      company: { name: slug, city: "Erbil" },
      profile: { preset: "krg", currency: "IQD", second_currency: "USD", calendar: "gregorian", rounding_minor: "250" },
      ...edition,
    },
  });
  expect(setup.ok(), await setup.text()).toBe(true);
  await page.addInitScript((s) => {
    // the sample shop switches the company itself, so only a first visit names one
    if (!localStorage.getItem("sarbast.sotun.workspace")) localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "en");
  }, slug);
}

test("every page of a shop with the sample data opens cleanly", async ({ page }) => {
  test.setTimeout(900_000);
  await company(page, { edition_profile: "inventory" }, "pages");
  await blockPriceHosts(page);
  const seen = watch(page);
  await open(page, seen, "/");
  await page.getByTestId("shop-sample").click();
  await expect(page.getByTestId("sample-banner")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("shop-counts")).toContainText("60", { timeout: 300_000 });
  await expect(page.getByTestId("sample-filling")).toBeHidden({ timeout: 60_000 });

  await walk(page, seen, SHOP_PAGES);

  for (const path of FIRST_RECORD) {
    await open(page, seen, path);
    const records = SHOP_PAGES[path] ?? "main tbody tr";
    const first = page
      .locator(records)
      .filter({ hasNot: page.locator("td[colspan]") })
      .first();
    if (!(await first.isVisible())) continue;
    seen.at(`${path} first record`);
    const link = first.locator("a[href]").first();
    await ((await link.count()) ? link : first).click();
    await seen.settle();
  }

  for (const path of PAGED) {
    await open(page, seen, path);
    const next = page.locator('main [data-testid="page-next"], main [data-testid="pager"] button:last-of-type').first();
    if (!(await next.isVisible()) || !(await next.isEnabled())) continue;
    seen.at(`${path} page 2`);
    await next.click();
    await seen.settle();
    await expect(
      page
        .locator(SHOP_PAGES[path] ?? "main tbody tr")
        .filter({ hasNot: page.locator("td[colspan]") })
        .first(),
    )
      .toBeVisible({ timeout: 10_000 })
      .catch(() => seen.found.add(`${path} page 2: empty list`));
  }

  expect([...seen.found]).toEqual([]);
});

test("every page of a gold company opens without an error", async ({ page }) => {
  test.setTimeout(600_000);
  await company(page, { gold: true }, "goldpages");
  await blockPriceHosts(page);
  const seen = watch(page);
  await open(page, seen, "/");
  const menu = await page
    .getByRole("navigation", { name: "Main navigation" })
    .locator('a[href^="/"]')
    .evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("href") ?? ""))]);
  await walk(page, seen, Object.fromEntries(menu.map((path) => [path, null])));
  expect([...seen.found]).toEqual([]);
});
