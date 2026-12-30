import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("goods are made, viewed, edited, moved and deleted on the simple pages", async ({ page }) => {
  await openApp(page, "fa", "/items", "light", "inventory", "simple");
  await page.getByTestId("item-add").click();
  await expect(page).toHaveURL(/\/items\/new$/);

  const form = page.getByTestId("item-form");
  await page.getByTestId("form-save").click();
  await expect(form.getByLabel("نام", { exact: false }).first()).toHaveAttribute("aria-invalid", "true");
  await form.getByLabel("نام", { exact: false }).first().fill("چسب آزمایشی");
  await form.getByLabel("قیمت فروش").fill("12000");
  await form.getByLabel("نرخ مالیات (%)").fill("9");
  await page.getByTestId("form-save").click();
  await expect(page).toHaveURL(/\/items$/);

  const row = page.getByRole("row").filter({ hasText: "چسب آزمایشی" });
  await row.getByRole("button", { name: /مشاهده/ }).click();
  await expect(page.getByTestId("classic-item")).toContainText("چسب آزمایشی");
  await expect(page.getByTestId("classic-item")).toContainText("۹%");

  await page.getByRole("button", { name: "ویرایش" }).first().click();
  await page.getByTestId("item-form").getByLabel("نام", { exact: false }).first().fill("چسب نو");
  await page.getByTestId("form-save").click();
  const renamed = page.getByRole("row").filter({ hasText: "چسب نو" });
  await expect(renamed).toBeVisible();

  await page.getByRole("link", { name: "حرکات انبار" }).click();
  await page.getByTestId("move-add").click();
  await expect(page).toHaveURL(/\/movements\/new$/);
  await page.getByRole("button", { name: /تعریف سریع کالا/ }).click();
  const quick = page.getByTestId("quick-item");
  await quick.getByLabel("نام کالا", { exact: false }).fill("میخ آزمایشی");
  await quick.getByRole("button", { name: "ثبت و انتخاب" }).click();
  await expect(quick).toHaveCount(0);
  await expect(page).toHaveURL(/\/movements\/new$/);
  await page.getByTestId("move-form").getByLabel("مقدار", { exact: false }).fill("7");
  await page.getByTestId("form-save").click();
  await expect(page).toHaveURL(/\/movements(\/(?!new)[^/]+)?$/);

  // moving by the menu: a reload would start the made-up data again
  await page.locator('a[href="/items"]').first().click();
  await renamed.getByRole("button", { name: /حذف/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف" }).click();
  await expect(renamed).toHaveCount(0);

  await page.goto("/items/nothing");
  await expect(page.getByText("این مورد پیدا نشد.")).toBeVisible();
});
