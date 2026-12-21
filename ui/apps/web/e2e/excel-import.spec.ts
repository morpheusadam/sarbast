import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Settings > Backup: import an edited Excel file, review, pick a conflict side, apply, undo. */
test("excel import: review, choose conflict field, apply, undo", async ({ page }) => {
  await openApp(page, "en", "/settings/backup");
  await page.getByTestId("excel-import-file").setInputFiles({
    name: "Parties.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from("PK-synthetic"),
  });
  const review = page.getByTestId("excel-review");
  await expect(review).toBeVisible();
  await expect(page.getByTestId("excel-review-count-conflict")).toContainText("1");
  await expect(page.getByTestId("excel-review-count-invalid")).toContainText("1");
  // invalid rows are not selectable
  await expect(page.getByTestId("excel-review-select-c5")).toHaveCount(0);
  await expect(page.getByTestId("excel-review-messages-c5")).toBeVisible();
  // the conflict row is off until the excel side is chosen
  await expect(page.getByTestId("excel-review-select-c2")).not.toBeChecked();
  await page.getByTestId("excel-review-choice-c2-phone-excel").check();
  await expect(page.getByTestId("excel-review-select-c2")).toBeChecked();
  await page.getByTestId("excel-review-apply").click();
  await expect(page.getByTestId("excel-review-applied")).toBeVisible();
  await expect(page.getByTestId("excel-review-state")).toBeVisible();
  await page.getByTestId("excel-review-undo").click();
  await expect(page.getByTestId("excel-review-undo-result")).toBeVisible();
  await page.getByTestId("excel-review-close").click();
  await expect(page.getByTestId("excel-import-recent")).toBeVisible();
});
