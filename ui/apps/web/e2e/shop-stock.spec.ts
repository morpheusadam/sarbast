import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Goods, warehouses, prices, labels and ordering in the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("a warehouse opens its goods, and a movement opens its document", async ({ page }) => {
  await open(page, "/warehouses");
  await page.getByTestId("warehouse-list").getByRole("link").first().click();
  await expect(page.getByTestId("warehouse-goods")).toContainText("IT-0");

  await page.locator('a[href="/stock"]').first().click();
  await page.getByTestId("stock-moves").locator('a[href^="/purchases/"]').first().click();
  await expect(page).toHaveURL(/\/purchases\/.+/);
});

test("an item made by mistake is deleted for good, a used one is not offered for it", async ({ page }) => {
  await open(page, "/items");
  // the shop list, not the books list shown until the edition is known
  await expect(page.getByTestId("item-table")).toBeVisible();
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("کالای اشتباهی");
  await panel.getByLabel("قیمت فروش").fill("1000");
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(page.getByTestId("item-summary")).toBeVisible();
  await page.getByTestId("item-delete").click();
  await page.getByTestId("delete-dialog").locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/items$/);
  await page.getByTestId("item-search").fill("کالای اشتباهی");
  await expect(page.getByTestId("item-table")).toHaveCount(0);
});

test("many prices change at once after a preview", async ({ page }) => {
  await open(page, "/prices");
  await page.getByTestId("price-value").fill("10");
  await page.getByTestId("price-preview").click();
  await expect(page.getByTestId("price-result")).toContainText("۱۳۲");
  await page.getByTestId("price-apply").click();
  await expect(page.getByTestId("price-batches")).toBeVisible();
  await page.getByTestId("price-undo").first().click();
});

test("chosen goods become barcode labels", async ({ page }) => {
  await open(page, "/labels");
  await expect(page.getByTestId("labels-print")).toBeDisabled();
  await page.getByTestId("labels-search").fill("انگشتر");
  await page
    .getByRole("button", { name: /انگشتر/ })
    .first()
    .click();
  await expect(page.getByTestId("labels-list")).toContainText("انگشتر");
  const fix = page.getByTestId("labels-no-barcode");
  if (await fix.isVisible()) await fix.getByRole("button").click();
  await expect(page.getByTestId("labels-preview").locator("svg").first()).toBeVisible();
  await expect(page.getByTestId("labels-print")).toBeEnabled();
});

test("what is running low becomes a purchase draft", async ({ page }) => {
  await open(page, "/order");
  await page.getByTestId("order-draft").first().click();
  await expect(page).toHaveURL(/\/purchases\/.+/);
});
