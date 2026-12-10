import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

const outDir = fileURLToPath(new URL("../../../../design/v02/", import.meta.url));

/** Main screens of the first full UI, in Persian (route, ready test id). */
const screens: readonly [name: string, path: string, ready: string][] = [
  ["home", "/", "home-open-docs"],
  ["sales", "/sales", "invoice-table"],
  ["sale-new", "/sales/new", "invoice-totals"],
  ["contacts", "/contacts", "contact-table"],
  ["money", "/money", "money-table"],
  ["items", "/items", "item-table"],
  ["reports", "/reports", "reports-hub"],
  ["settings", "/settings", "settings"],
  ["gold-counter", "/gold/counter", "counter-lines-or-empty"],
  ["gold-rates", "/gold/rates", "gold-rates"],
  ["gold-tags", "/gold/tags", "tags-table"],
  ["gold-fixing", "/gold/fixing", "unfixed-table"],
];

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
}

test.describe("v02 screenshots", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "screenshots come from Chromium only");
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const theme of ["light", "dark"] as const) {
    test(`dashboard fa ${theme}`, async ({ page }) => {
      await openApp(page, "fa", "/dashboard", theme);
      await expect(page.getByTestId("dashboard")).toBeVisible();
      await settle(page);
      await page.screenshot({ path: `${outDir}dashboard-fa-${theme}.png` });
    });
  }

  test("dashboard en", async ({ page }) => {
    await openApp(page, "en", "/dashboard");
    await expect(page.getByTestId("dashboard")).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${outDir}dashboard-en-light.png` });
  });

  test("dashboard phone fa", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, "fa", "/dashboard");
    await expect(page.getByTestId("dashboard")).toBeVisible();
    await settle(page);
    await page.screenshot({ path: `${outDir}dashboard-fa-phone.png` });
  });

  test("home phone fa", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, "fa");
    await settle(page);
    await page.screenshot({ path: `${outDir}home-fa-phone.png` });
  });

  for (const [name, path, ready] of screens) {
    test(`${name} fa`, async ({ page }) => {
      await openApp(page, "fa", path);
      if (ready === "counter-lines-or-empty") await expect(page.getByTestId("counter")).toBeVisible();
      else await expect(page.getByTestId(ready)).toBeVisible();
      await settle(page);
      await page.screenshot({ path: `${outDir}${name}-fa.png` });
    });
  }
});
