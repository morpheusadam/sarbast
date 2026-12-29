import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Quotations, due dates, warnings and extra costs of the shop, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

const addRing = async (page: Page) => {
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("line-0-qty")).toBeVisible();
};

test("a quotation without a name becomes a sale in one step", async ({ page }) => {
  await open(page, "/sales/new");
  await addRing(page);
  await expect(page.getByTestId("invoice-due")).toBeVisible();
  await page.getByTestId("invoice-save-draft").click();
  await expect(page.getByTestId("invoice-share")).toBeVisible();
  await expect(page.getByText("پیش‌فاکتور").first()).toBeVisible();

  await page.getByTestId("invoice-make-final").click();
  const dialog = page.getByTestId("shop-finalize");
  await expect(dialog.getByTestId("settle-part")).toBeDisabled();
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("تسویه‌شده").first()).toBeVisible();
  await expect(page.getByTestId("invoice-moves")).toContainText("خروج");
});

test("a price with a zero too few is pointed at, and the sale still goes through", async ({ page }) => {
  await open(page, "/sales/new");
  await addRing(page);
  const price = page.getByTestId("line-0-price");
  const usual = (await price.inputValue()).replace(/[^0-9۰-۹]/g, "");
  await price.fill(usual.slice(0, -1));
  await expect(page.getByText("صفرهای این قیمت را دوباره ببینید.")).toBeVisible();
  await page.getByTestId("invoice-post").click();
  await expect(page.getByText("تسویه‌شده").first()).toBeVisible();
});

test("freight paid to the seller is added to the purchase", async ({ page }) => {
  await open(page, "/purchases/new");
  await addRing(page);
  await page.getByTestId("invoice-extra-add").click();
  await page.getByTestId("invoice-extra-amount").fill("7000");
  await expect(page.getByTestId("invoice-summary")).toContainText("هزینه‌های جانبی");
  await page.getByTestId("invoice-post").click();
  await expect(page.getByTestId("invoice-moves")).toContainText("ورود");
  await expect(page.getByRole("cell", { name: "هزینه‌های جانبی" })).toBeVisible();
  // on a phone the sums stand under the table, numbers and all
  await page.setViewportSize({ width: 390, height: 800 });
  const sums = page.getByTestId("invoice-totals-phone");
  await expect(sums).toBeVisible();
  await expect(sums).toContainText("هزینه‌های جانبی");
  await expect(sums).toContainText("۷");
});

test("a quotation sold on credit is given a day to pay by", async ({ page }) => {
  await open(page, "/sales/new");
  await addRing(page);
  await page.getByTestId("invoice-save-draft").click();
  await page.getByTestId("invoice-make-final").click();
  const dialog = page.getByTestId("shop-finalize");
  await dialog.getByTestId("finalize-party").fill("کاوه");
  await page.getByRole("option").first().click();
  await dialog.getByTestId("settle-none").click();
  const due = dialog.getByTestId("finalize-due");
  await expect(due).not.toHaveValue(await dialog.getByTestId("finalize-date").inputValue());
});
