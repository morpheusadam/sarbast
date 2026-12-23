import { expect, test } from "@playwright/test";
import { axeViolations } from "@sarbast/test-kit";
import { openApp } from "./helpers";
import { blockPriceHosts } from "./market-routes";

test.use({ viewport: { width: 1440, height: 900 } });

test.describe("settings: price sources", () => {
  test.beforeEach(async ({ page }) => {
    await blockPriceHosts(page);
  });

  test("opens from the settings navigation", async ({ page }) => {
    await openApp(page, "en", "/settings");
    await page.locator('nav a[href="/settings/market"]').click();
    await expect(page).toHaveURL(/\/settings\/market$/);
    await expect(page.getByTestId("settings-market-panel")).toBeVisible();
    for (const kind of ["metals", "fx", "crypto"]) await expect(page.getByTestId(`market-card-${kind}`)).toBeVisible();
  });

  test("keyed metals provider shows the API key input and the key persists", async ({ page }) => {
    await openApp(page, "en", "/settings/market");
    await expect(page.getByTestId("market-key-metals")).toHaveCount(0);
    await page.getByTestId("market-provider-metals").selectOption("metals-dev");
    const key = page.getByTestId("market-key-metals");
    await expect(key).toBeVisible();
    await expect(page.getByTestId("market-key-missing-metals")).toBeVisible();
    await key.fill("test-key-123");
    await expect(page.getByTestId("market-key-missing-metals")).toHaveCount(0);

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("sarbast.market.settings") ?? "{}"));
    expect(stored.metals).toBe("metals-dev");
    expect(stored.keys["metals-dev"]).toBe("test-key-123");

    await page.reload();
    await expect(page.getByTestId("market-provider-metals")).toHaveValue("metals-dev");
    await expect(page.getByTestId("market-key-metals")).toHaveValue("test-key-123");
  });

  test("manual IQD rate persists", async ({ page }) => {
    await openApp(page, "en", "/settings/market");
    await page.getByTestId("market-manual-IQD").fill("1475");
    await page.reload();
    await expect(page.getByTestId("market-manual-IQD")).toHaveValue(/^1,?475$/);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("sarbast.market.settings") ?? "{}"));
    expect(String(stored.manual.IQD).replace(/,/g, "")).toBe("1475");
  });

  test("axe: zero violations on /settings/market", async ({ page }) => {
    await openApp(page, "en", "/settings/market");
    await expect(page.getByTestId("settings-market-panel")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
});
