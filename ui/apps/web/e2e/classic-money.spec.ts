import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory", "simple");
const save = (page: Page) => page.getByTestId("form-save").click();

async function removeRow(page: Page, rows: string, text: string) {
  const row = page.getByTestId(rows).getByRole("row").filter({ hasText: text });
  await row.getByRole("button", { name: /حذف/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف" }).click();
}

test("a bank is made, viewed, edited and deleted on the simple pages", async ({ page }) => {
  await open(page, "/banks");
  await page.getByTestId("bank-add").click();
  await save(page);
  await expect(page.getByTestId("bank-name")).toHaveAttribute("aria-invalid", "true");
  await page.getByTestId("bank-name").fill("صندوق دوم");
  await save(page);
  await expect(page.getByTestId("classic-bank")).toContainText("صندوق دوم");

  await page.getByRole("button", { name: "ویرایش" }).click();
  await page.getByTestId("bank-name").fill("صندوق سوم");
  await page.getByTestId("bank-balance").fill("5000");
  await save(page);
  await expect(page.getByTestId("classic-bank")).toContainText("صندوق سوم");
  await page.getByRole("button", { name: "بازگشت" }).click();

  // a bank with entries stays
  await removeRow(page, "bank-rows", "صندوق فروشگاه");
  await expect(page.getByText("امکان حذف بانک با تراکنش وجود ندارد.")).toBeVisible();

  await page.goto("/banks/nothing");
  await expect(page.getByText("این مورد پیدا نشد.")).toBeVisible();
});

test("a receipt is made, viewed, edited and deleted on the simple pages", async ({ page }) => {
  await open(page, "/money?new=receipt");
  await expect(page).toHaveURL(/\/money\/new\?type=receipt/);
  await expect(page.getByTestId("payment-form").locator("input").first()).toHaveValue(/^R-/);
  await page.getByTestId("payment-kind").selectOption("payment");
  await expect(page.getByTestId("payment-form").locator("input").first()).toHaveValue(/^PY-/);
  await page.getByTestId("payment-kind").selectOption("receipt");
  await save(page);
  await expect(page.getByTestId("money-amount")).toHaveAttribute("aria-invalid", "true");
  await page.getByTestId("money-account").selectOption({ index: 1 });
  await page.getByTestId("money-amount").fill("7000");
  await page.getByTestId("payment-reference").fill("REF-77");
  await save(page);
  await expect(page.getByTestId("classic-payment")).toContainText("REF-77");

  await page.getByRole("button", { name: "ویرایش" }).click();
  await page.getByTestId("payment-reference").fill("REF-88");
  await save(page);
  await expect(page.getByTestId("classic-payment")).toContainText("REF-88");
  await page.getByRole("button", { name: "بازگشت" }).click();

  await removeRow(page, "payment-rows", "REF-88");
  await expect(page.getByTestId("payment-rows")).not.toContainText("REF-88");
});

test("an expense is made, viewed, edited and deleted on the simple pages", async ({ page }) => {
  await open(page, "/expenses");
  await page.getByTestId("expense-add").click();
  await save(page);
  await expect(page.getByTestId("expense-description")).toHaveAttribute("aria-invalid", "true");
  await page.getByTestId("expense-description").fill("کرایه آزمایشی");
  await page.getByTestId("money-account").selectOption({ index: 1 });
  await page.getByTestId("money-amount").fill("3000");
  await save(page);
  await expect(page.getByTestId("classic-expense")).toContainText("کرایه آزمایشی");

  await page.getByRole("button", { name: "ویرایش" }).click();
  await page.getByTestId("expense-description").fill("قبض آزمایشی");
  await save(page);
  await expect(page.getByTestId("classic-expense")).toContainText("قبض آزمایشی");
  await page.getByRole("button", { name: "بازگشت" }).click();

  await removeRow(page, "expense-rows", "قبض آزمایشی");
  await expect(page.getByText("قبض آزمایشی")).toHaveCount(0);
});
