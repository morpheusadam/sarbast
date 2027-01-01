import { expect, type Page, test } from "@playwright/test";
import { blockPriceHosts } from "../market-routes";
import { company, open, watch } from "./pages";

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

async function walk(page: Page, seen: ReturnType<typeof watch>, pages: Record<string, string | null>) {
  for (const [path, records] of Object.entries(pages)) {
    await open(page, seen, path);
    // the shop's expenses open on this month, which is empty in its first days
    const month = page.getByTestId("expense-month");
    if (records && (await month.count())) await month.selectOption("");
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
