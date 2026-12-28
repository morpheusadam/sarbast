import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** A shopkeeper's day in the Sales & Inventory edition, in Persian. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("a new item gets its stock, moves to the back store and is corrected", async ({ page }) => {
  await open(page, "/items");
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("چای لاهیجان");
  await panel.getByLabel("قیمت فروش").fill("120000");
  await panel.getByLabel("قیمت خرید").fill("90000");
  await panel.getByLabel("موجودی فعلی").fill("10");
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(panel).toHaveCount(0);

  await page.locator('a[href="/stock/transfers"]').click();
  await page.getByTestId("transfer-new").click();
  const move = page.getByTestId("transfer-dialog");
  await move.getByRole("combobox", { name: "کالا" }).click();
  await page.locator('[role="option"]').filter({ hasText: "چای لاهیجان" }).click();
  await expect(move.getByText(/موجودی فعلی: .*۱۰/)).toBeVisible();
  await move.getByLabel("تعداد").fill("1");
  await move.getByRole("button", { name: "ثبت انتقال" }).click();
  await expect(move).toHaveCount(0);
  await expect(page.getByText("انجام شد").first()).toBeVisible();
});

test("correcting stock asks in plain words and refuses more than there is", async ({ page }) => {
  await open(page, "/items");
  await page.locator("tbody tr").first().locator("td").nth(1).click();
  await page.getByTestId("item-adjust").click();
  const dialog = page.getByTestId("adjust-dialog");
  await dialog.getByLabel("چه تعداد").fill("999999");
  await expect(dialog.getByText("این مقدار در این انبار نیست.")).toBeVisible();
  await dialog.getByLabel("چه تعداد").fill("1");
  await dialog.getByRole("button", { name: "ثبت", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("item-moves").getByText("اصلاح").first()).toBeVisible();
});
