import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** The money side of a shop's day in the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("a receipt settles an open invoice and is corrected in one step", async ({ page }) => {
  await open(page, "/sales/new");
  await page.getByTestId("goods-search").fill("انگشتر");
  await page.keyboard.press("Enter");
  await page.getByTestId("invoice-party").fill("کاوه");
  await page.locator('[role="option"]').first().click();
  await page.getByTestId("settle-part").click();
  await page.getByTestId("tender-0-amount").fill("50000");
  await page.getByTestId("invoice-post").click();
  await expect(page.getByText("بخشی پرداخت‌شده").first()).toBeVisible();

  await page.locator('a[href="/money"]').first().click();
  await page.getByTestId("money-receive").click();
  const dialog = page.getByTestId("payment-dialog");
  await dialog.getByTestId("payment-party").fill("کاوه");
  await page.locator('[role="option"]').first().click();
  await dialog.getByTestId("payment-invoices").getByRole("checkbox").first().check();
  await dialog.getByTestId("payment-settle-full").click();
  await expect(dialog.getByTestId("payment-amount")).not.toHaveValue("");
  await page.keyboard.press("Control+s");
  await expect(dialog).toHaveCount(0);

  const lines = page.getByTestId("money-line");
  await expect(lines.first().getByTestId("money-invoice")).toContainText("S-");
  await lines.first().getByTestId("money-correct").click();
  await dialog.getByTestId("payment-amount").fill("1000");
  await page.keyboard.press("Control+s");
  await expect(dialog).toHaveCount(0);
  await expect(lines.first()).toContainText("۱٬۰۰۰");
  await expect(lines.nth(1)).toContainText("باطل");

  // what was saved comes back: the amount and the invoice it paid, which can be unticked
  await lines.first().getByTestId("money-correct").click();
  await expect(dialog.getByTestId("payment-amount")).toHaveValue("1,000");
  await expect(dialog.getByTestId("payment-invoices").getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(dialog.getByTestId("payment-invoices")).toContainText("S-");
});

test("a corrected transfer keeps its bank fee", async ({ page }) => {
  await open(page, "/money");
  await page.getByTestId("money-transfer").click();
  const form = page.getByTestId("transfer-form");
  await form.getByTestId("transfer-amount").fill("100000");
  await form.getByTestId("transfer-fee").fill("2500");
  await form.locator('button[type="submit"]').click();
  await expect(form).toHaveCount(0);
  await page.getByTestId("money-line").first().getByTestId("money-correct").click();
  await expect(form.getByTestId("transfer-fee")).toHaveValue("2,500");
});

test("other income is entered and listed apart from the costs", async ({ page }) => {
  await open(page, "/expenses");
  await page.getByTestId("expense-kind-income").click();
  await expect(page.getByTestId("expense-empty")).toBeVisible();
  await page.getByTestId("shop-expense-new").click();
  const form = page.getByTestId("shop-expense-form");
  await form.getByRole("button", { name: "دستهٔ دیگر" }).click();
  await form.getByTestId("expense-category-name").fill("تعمیر");
  await form.getByRole("button", { name: "افزودن" }).click();
  await form.getByTestId("expense-amount").fill("40000");
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("expense-detail")).toContainText("۴۰٬۰۰۰");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("expense-totals")).toContainText("۴۰٬۰۰۰");
  await page.getByTestId("expense-kind-expense").click();
  await expect(page.getByTestId("expense-empty")).toBeVisible();
});

test("a monthly expense is recorded, shown with its drawer and offered again", async ({ page }) => {
  await open(page, "/expenses");
  await page.getByTestId("shop-expense-new").click();
  const form = page.getByTestId("shop-expense-form");
  await form.getByTestId("expense-common-rent").click();
  await form.getByTestId("expense-amount").fill("750000");
  await form.getByTestId("expense-reason").fill("اجارهٔ مغازه");
  await form.getByTestId("expense-repeat").check();
  await form.locator('button[type="submit"]').click();
  const detail = page.getByTestId("expense-detail");
  await expect(detail).toContainText("۷۵۰٬۰۰۰");
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(page.getByTestId("expense-totals")).toContainText("۷۵۰٬۰۰۰");
  await expect(page.getByTestId("expense-row").first()).toBeAttached();
});

test("a bounced cheque asks first and says the debt comes back", async ({ page }) => {
  await open(page, "/cheques");
  const rows = page.getByTestId("cheque-row");
  await rows.first().getByTestId("cheque-bounced").click();
  const confirm = page.getByTestId("cheque-confirm");
  await expect(confirm).toContainText("برمی‌گردد");
  await confirm.locator('button[type="submit"]').click();
  await expect(confirm).toHaveCount(0);
});

test("the drawer is counted before the expected money is told", async ({ page }) => {
  await open(page, "/cash-count");
  const box = page.getByTestId("cash-box").first();
  await expect(box.getByTestId("cashcount-diff")).toHaveCount(0);
  await box.getByTestId("cashcount-total").fill("18000000");
  await expect(box.getByTestId("cashcount-diff")).toContainText("کم است");
  await box.getByTestId("cashcount-save").click();
  await expect(box.getByTestId("cash-last")).toContainText("۱۸٬۰۰۰٬۰۰۰");
});
