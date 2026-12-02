import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

const designDir = fileURLToPath(new URL("../../../../design/", import.meta.url));

test.describe("M0 screenshots", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "screenshots come from Chromium only");

  for (const locale of ["fa", "en"] as const) {
    test(`hello shell (${locale})`, async ({ page }) => {
      await openApp(page, locale);
      await expect(page.getByTestId("home-greeting")).toBeVisible();
      await page.screenshot({ path: `${designDir}m0-hello-${locale}.png` });
    });
  }

  test("hello shell phone (fa)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, "fa");
    await page.screenshot({ path: `${designDir}m0-hello-fa-phone.png` });
  });
});
