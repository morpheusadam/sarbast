import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Settings > Backup: the Excel export button downloads one zip. */
test("export to Excel folder downloads a zip", async ({ page }) => {
  await openApp(page, "en", "/settings/backup");
  await expect(page.getByTestId("excel-export-now")).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("excel-export-now").click()]);
  expect(download.suggestedFilename()).toMatch(/\.zip$/);
});
