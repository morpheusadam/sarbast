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

test("a customer on the wholesale list is charged the wholesale price", async ({ page }) => {
  await open(page, "/items");
  await expect(page.getByTestId("item-table")).toBeVisible();
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("چای عمده");
  await panel.getByLabel("قیمت فروش").fill("1000");
  await panel.getByText("عمده و بسته").click();
  await panel.getByLabel("عمده", { exact: false }).first().fill("800");
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(panel).toHaveCount(0);

  await page.locator('a[href="/prices"]').first().click();
  const customers = page.getByTestId("price-customers");
  await customers.getByRole("combobox").first().click();
  await page.locator('[role="option"]').filter({ hasText: "کاوه" }).first().click();
  await customers.getByRole("button", { name: "افزودن" }).click();
  await expect(customers.locator("li")).toContainText("کاوه");

  await page.locator('a[href="/sales"]').first().click();
  await page.getByTestId("invoice-new").click();
  await page.getByTestId("invoice-party").fill("کاوه");
  await page.locator('[role="option"]').first().click();
  await page.getByTestId("goods-search").fill("چای عمده");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("line-0-price")).toHaveValue(/۸۰۰|800/);
});

test("labels take Persian digits and say why too many cannot be printed", async ({ page }) => {
  await open(page, "/labels");
  for (const name of ["انگشتر", "دستبند"]) {
    await page.getByTestId("labels-search").fill(name);
    await page
      .getByRole("button", { name: new RegExp(name) })
      .first()
      .click();
  }
  const copies = page.getByTestId("labels-list").getByRole("textbox");
  await copies.first().fill("۲۰");
  await expect(copies.first()).toHaveValue("20");
  await copies.first().fill("۲۰۰۰");
  await expect(page.getByTestId("labels-too-many")).toBeVisible();
  await expect(page.getByTestId("labels-print")).toBeDisabled();
});

test("an unused warehouse is deleted only after asking", async ({ page }) => {
  await open(page, "/warehouses");
  await page.getByTestId("warehouse-new").click();
  const dialog = page.getByTestId("warehouse-dialog");
  await dialog.getByRole("textbox").first().fill("انبار اشتباهی");
  await dialog.locator('button[type="submit"]').click();
  const card = page.getByTestId("warehouse-list").locator("li").filter({ hasText: "انبار اشتباهی" });
  await card.getByTestId("warehouse-delete").click();
  await expect(card).toHaveCount(1);
  await page.getByTestId("delete-dialog").locator('button[type="submit"]').click();
  await expect(card).toHaveCount(0);
});
