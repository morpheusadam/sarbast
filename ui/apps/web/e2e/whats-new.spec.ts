import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** FAM-16 / D22: the «what changed» panel (once per version, reachable from About) and the classic layout option. */
test.describe("what changed + classic layout", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Chromium only");

  for (const locale of ["fa", "en"] as const) {
    test(`notes show once, then stay reachable from About ${locale}`, async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
      await openApp(page, locale, "/");
      const toast = page.getByTestId("whats-new-toast");
      await expect(toast).toBeVisible();
      await toast.getByRole("button").first().click();
      await expect(page.getByTestId("whats-new-dialog")).toContainText("Round");
      await page.keyboard.press("Escape");
      await expect(toast).toHaveCount(0);
      await page.reload();
      await expect(page.getByTestId("home-open-docs")).toBeVisible();
      await expect(page.getByTestId("whats-new-toast")).toHaveCount(0);
    });

    test(`classic layout is a saved setting ${locale}`, async ({ page }) => {
      await openApp(page, locale, "/");
      await expect(page.locator("html")).toHaveAttribute("data-ui", "current");
      await page.getByTestId("prefs-open").click();
      await page.getByTestId("prefs-layout").locator("button, [role=radio]").last().click();
      await expect(page.locator("html")).toHaveAttribute("data-ui", "classic");
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-ui", "classic");
    });
  }
});
