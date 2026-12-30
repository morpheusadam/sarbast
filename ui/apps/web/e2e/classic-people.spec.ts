import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("the simple shop's customers: create, view, statement, edit, delete", async ({ page }) => {
  await openApp(page, "fa", "/contacts", "light", "inventory", "simple");
  await page.getByTestId("contact-new").click();
  await page.getByTestId("contact-name").fill("مشتری آزمایشی");
  await page.getByTestId("form-save").click();

  const row = page.getByTestId("people-table").getByRole("row").filter({ hasText: "مشتری آزمایشی" });
  await expect(row).toContainText("تسویه");
  await row.getByRole("button", { name: /^مشاهده/ }).click();
  await expect(page.getByTestId("classic-person")).toContainText("تأیید شده");
  await page.getByRole("button", { name: "صورت‌حساب", exact: true }).click();
  await expect(page.getByTestId("classic-statement")).toContainText("مانده پایان دوره");
  await page.getByRole("button", { name: "بازگشت" }).click();

  await page.getByRole("button", { name: "ویرایش", exact: true }).click();
  await page.getByLabel("تلفن").fill("09121111111");
  await page.getByTestId("form-save").click();
  await expect(row).toContainText("09121111111");

  await row.getByRole("button", { name: /^حذف/ }).click();
  await page.getByTestId("ask-delete").getByRole("button", { name: "حذف" }).click();
  await expect(row).toHaveCount(0);

  await page.goto("/contacts/nothing");
  await expect(page.getByText("این مورد پیدا نشد.")).toBeVisible();
});
