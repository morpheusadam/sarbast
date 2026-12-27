import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

// a 1x1 PNG; the OCR engine is replaced by a stub that returns a synthetic slip text
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const SLIP = `بانک ملی ایران
مبلغ: ۱,۲۵۰,۰۰۰ ریال
تاریخ: ۱۴۰۴/۰۹/۲۳ ساعت ۱۴:۳۵
شماره پیگیری: ۸۴۱۲۳۵۹۶۷۰۱۲
از کارت: ۶۰۳۷-۹۹**-****-۱۲۳۴`;

test("a slip photo is read, checked by the user and fills the payment form", async ({ page }) => {
  await page.addInitScript((text) => {
    (globalThis as { __sarbastOcrStub?: () => string }).__sarbastOcrStub = () => text;
  }, SLIP);
  await openApp(page, "en", "/sales");
  await page
    .locator("tbody tr")
    .filter({ hasText: /Posted/ })
    .filter({ hasNotText: /Return/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/sales\/[^/]+$/);
  const panel = page.getByTestId("attachments-panel");
  await panel
    .getByTestId("attachment-add-input")
    .setInputFiles({ name: "slip.png", mimeType: "image/png", buffer: PNG });
  await panel.getByTestId("attachment-thumb-0").click();
  await expect(panel.getByTestId("attachment-image")).toBeVisible();

  await panel.getByTestId("attachment-read-slip").click();
  const review = page.getByTestId("slip-review");
  await expect(review.getByTestId("slip-amount")).toHaveValue("1250000");
  await expect(review.getByTestId("slip-date")).toHaveValue("1404/09/23");
  await expect(review.getByTestId("slip-ref")).toHaveValue("841235967012");
  await expect(review.getByTestId("slip-card")).toContainText("1234");
  // nothing is filled until the person has looked at the amount and the date
  await expect(review.getByTestId("slip-apply")).toBeDisabled();
  await review.getByTestId("slip-amount").focus();
  await review.getByTestId("slip-date").focus();
  await expect(review.getByTestId("slip-apply")).toBeEnabled();
  await review.getByTestId("slip-apply").click();

  await expect(page).toHaveURL(/\/money/);
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator('input[value="841235967012"]')).toBeVisible();
});
