import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("a warehouse is made, viewed, edited and deleted on the simple pages", async ({ page }) => {
  await openApp(page, "fa", "/warehouses", "light", "inventory", "simple");
  await page.getByTestId("warehouse-add").click();
  await expect(page).toHaveURL(/\/warehouses\/new$/);

  await page.getByTestId("form-save").click();
  await expect(page.getByLabel("نام", { exact: false }).first()).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("نام", { exact: false }).first().fill("انبار شمال");
  await page.getByLabel("آدرس").fill("خیابان گلستان");
  await page.getByTestId("form-save").click();
  await expect(page).toHaveURL(/\/warehouses$/);

  const row = page.getByRole("row").filter({ hasText: "انبار شمال" });
  await row.getByRole("button", { name: /مشاهده/ }).click();
  await expect(page.getByTestId("classic-warehouse")).toContainText("خیابان گلستان");

  await page.getByRole("button", { name: "ویرایش" }).click();
  await page.getByLabel("نام", { exact: false }).first().fill("انبار جنوب");
  await page.getByTestId("form-save").click();
  const renamed = page.getByRole("row").filter({ hasText: "انبار جنوب" });
  await expect(renamed).toBeVisible();

  await renamed.getByRole("button", { name: /حذف/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف" }).click();
  await expect(renamed).toHaveCount(0);

  await page.goto("/warehouses/nothing");
  await expect(page.getByText("این مورد پیدا نشد.")).toBeVisible();
});
