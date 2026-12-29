import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** A return made from a discounted sale gives back what was charged, not the list price. */
test("returning one of two items refunds its share of the discounted price", async ({ page }) => {
  await openApp(page, "fa", "/sales/new", "light", "inventory");
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  await page.getByTestId("line-0-qty").fill("2");
  await page.getByTestId("invoice-discount").fill("10%");
  await expect(page.getByTestId("invoice-summary")).toContainText("۲۱۶");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("تسویه‌شده").first()).toBeVisible();

  await page.getByTestId("invoice-return").click();
  await page.getByTestId("return-qty-0").fill("1");
  await page.getByTestId("return-confirm").click();
  await expect(page).toHaveURL(/sales-returns|returns/);
  await expect(page.locator("main")).toContainText("۱۰۸");
});
