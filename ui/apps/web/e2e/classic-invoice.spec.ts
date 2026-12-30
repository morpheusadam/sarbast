import { expect, test } from "@playwright/test";
import { openApp, pick } from "./helpers";

test("an invoice is made, paid, edited and deleted on the simple pages", async ({ page }) => {
  await openApp(page, "fa", "/sales", "light", "inventory", "simple");
  await page.getByTestId("invoice-add").click();
  await expect(page).toHaveURL(/\/sales\/new$/);

  // the same product twice is one row of two
  const search = page.getByTestId("invoice-search");
  for (const quantity of ["1", "2"]) {
    await search.click();
    await search.press("Enter");
    await expect(page.getByTestId("invoice-line")).toHaveCount(1);
    await expect(page.getByLabel("تعداد", { exact: true })).toHaveValue(quantity);
  }

  // a debt needs a customer
  await page.getByTestId("form-save").click();
  const settle = page.getByTestId("invoice-settle");
  await settle.getByTestId("settle-debt").click();
  await settle.getByRole("button", { name: "ثبت فاکتور" }).click();
  await expect(settle.getByTestId("settle-error")).toContainText("باید مشتری را انتخاب کنید");
  await settle.getByRole("button", { name: "بازگشت" }).click();
  await pick(page.getByTestId("invoice-customer"), 1);

  await page.getByTestId("form-save").click();
  await settle.getByTestId("settle-part").click();
  await settle.getByTestId("settle-amount").fill("10000");
  await settle.getByTestId("settle-method").selectOption("cash");
  await settle.getByTestId("settle-account").selectOption({ index: 1 });
  await settle.getByRole("button", { name: "ثبت فاکتور" }).click();

  const view = page.getByTestId("classic-invoice");
  await expect(view).toContainText("بخشی پرداخت شده");
  await page.getByTestId("invoice-pay").click();
  await settle.getByTestId("settle-full").click();
  await settle.getByTestId("settle-method").selectOption("cash");
  await settle.getByTestId("settle-account").selectOption({ index: 1 });
  await settle.getByRole("button", { name: "ثبت پرداخت" }).click();
  await expect(page.getByTestId("invoice-pay")).toHaveCount(0);

  // the edit path: an invoice bought on credit
  await page.goto("/purchases/new");
  await expect(page.getByTestId("invoice-kind")).toHaveValue("purchase");
  await pick(page.getByTestId("invoice-customer"), 1);
  await search.click();
  await search.press("Enter");
  await page.getByTestId("form-save").click();
  await settle.getByTestId("settle-debt").click();
  await settle.getByRole("button", { name: "ثبت فاکتور" }).click();
  await page.getByTestId("invoice-edit").click();
  await page.getByRole("button", { name: "یکی بیشتر" }).click();
  await page.getByLabel("یادداشت").fill("سفارش بهار");
  await page.getByTestId("form-save").click();
  await expect(view).toContainText("سفارش بهار");

  const address = page.url();
  await page.getByRole("button", { name: "حذف فاکتور" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف فاکتور" }).click();
  await expect(page.getByTestId("classic-invoices")).toBeVisible();
  expect(page.url()).not.toBe(address);
  await expect(page.getByTestId("invoice-table")).not.toContainText("P-318");

  await page.goto("/sales/nothing");
  await expect(page.getByText("این فاکتور وجود ندارد.")).toBeVisible();
});
