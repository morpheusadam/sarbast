import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";

/** The tax portal screen against the real server, whose books use the Kurdistan profile. */
test.use({ storageState: STORAGE_STATE });

test("the tax portal says it needs the Iran profile", async ({ page }) => {
  await page.goto("/tax-portal");
  await expect(page.getByTestId("tax-portal")).toContainText("Iran country profile");
  await page.goto("/sales");
  await expect(page.getByTestId("invoice-new")).toBeVisible();
  await expect(page.getByTestId("tax-portal-open")).toHaveCount(0);
});
