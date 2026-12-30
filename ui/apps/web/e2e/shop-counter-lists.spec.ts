import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

const PACK_CODE = "6260000123457";

test("the counter follows the customer's price list and sells a carton by its barcode", async ({ page }) => {
  await openApp(page, "fa", "/items", "light", "inventory");
  await expect(page.getByTestId("item-table")).toBeVisible();
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("چای عمده");
  await panel.getByLabel("قیمت فروش").fill("1000");
  await panel.getByText("عمده و بسته").click();
  await panel.getByLabel("عمده", { exact: false }).first().fill("800");
  await panel.getByLabel("تعداد در هر بسته", { exact: false }).fill("12");
  await panel.getByLabel("قیمت بسته", { exact: false }).fill("11000");
  await panel.getByLabel("بارکد بسته", { exact: false }).fill(PACK_CODE);
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(panel).toHaveCount(0);

  // A reload would empty the mock, so move inside the app.
  await page.locator('a[href="/prices"]').first().click();
  const customers = page.getByTestId("price-customers");
  await customers.getByRole("combobox").first().click();
  await page.locator('[role="option"]').filter({ hasText: "کاوه" }).first().click();
  await customers.getByRole("button", { name: "افزودن" }).click();
  await expect(customers.locator("li")).toContainText("کاوه");

  await page.locator('a[href="/counter"]').first().click();
  const search = page.getByTestId("counter-search");
  const total = page.getByTestId("counter-total");
  await search.fill("چای عمده");
  await expect(page.getByTestId("counter-hits")).toBeVisible();
  await search.press("Enter");
  await search.fill(PACK_CODE);
  await search.press("Enter");
  await expect(page.getByTestId("counter-qty-1")).toHaveValue("1");
  // one piece and one carton at retail
  await expect(total).toContainText(/۱۲٬۰۰۰|12,000/);

  // the wholesale customer: 800 the piece, and the carton never costs more than its pieces
  await page.locator("#counter-customer").fill("کاوه");
  await page.locator('[role="option"]').filter({ hasText: "کاوه" }).first().click();
  await expect(total).toContainText(/۱۰٬۴۰۰|10,400/);

  await page.getByTestId("counter-way-credit").click();
  await page.getByTestId("counter-sell").click();
  await expect(page.getByTestId("counter-qty-0")).toHaveCount(0);
  await page.locator('a[href="/sales"]').first().click();
  await page.getByText("کاوه").filter({ visible: true }).first().click();
  await expect(page.getByText(/۱۰٬۴۰۰|10,400/).first()).toBeVisible();
});

for (const [role, lines] of [
  ["owner", 1],
  ["shop.seller", 0],
] as const) {
  test(`a sale says what it made only to who may see cost: ${role}`, async ({ page }) => {
    await openApp(page, "fa", "/counter", "light", "inventory");
    // openApp clears the store on the first load, so the role is set after it
    await page.evaluate((r) => localStorage.setItem("sarbast.mock.role", r), role);
    await page.reload();
    await page.getByTestId("counter-quick").first().click();
    await page.getByTestId("counter-sell").click();
    await expect(page.getByTestId("counter-qty-0")).toHaveCount(0);
    // a reload would empty the mock, so move inside the app; the newest sale is the first row
    await page.locator('a[href="/sales"]').first().click();
    await page.getByTestId("invoice-table").getByRole("row").nth(1).click();
    await expect(page.getByTestId("invoice-totals-phone")).toBeAttached();
    await expect(page.getByTestId("invoice-profit")).toHaveCount(lines);
  });
}
