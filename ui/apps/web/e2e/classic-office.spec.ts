import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory", "simple");
const said = (page: Page, text: string) => expect(page.getByText(text).first()).toBeVisible();

test("the shop's first page, top bar and accounts", async ({ page }) => {
  await open(page, "/");
  await expect(page.getByTestId("tile-sales")).toBeVisible();
  await expect(page.getByTestId("tile-expenses")).toBeVisible();
  await said(page, "آخرین فاکتورها");
  await expect(page.getByTestId("calculator-open")).toHaveCount(0);
  await expect(page.getByTestId("year-line")).toContainText("سال مالی فعال");

  await page.getByTestId("classic-rate").click();
  await page.getByRole("textbox", { name: /نرخ امروز دلار/ }).fill("1500");
  await page.getByTestId("classic-rate-save").click();
  await expect(page.getByTestId("classic-rate")).toContainText("۱");
  await expect(page.getByTestId("tile-sales")).toContainText("دلار");

  await page.getByRole("link", { name: "حساب‌ها", exact: true }).first().click();
  await page.getByRole("button", { name: "+ حساب جدید" }).click();
  await page.getByTestId("form-save").click();
  await said(page, "این فیلد الزامی است.");
  await page.getByRole("textbox", { name: "نام حساب" }).fill("Second shop");
  await page.getByRole("textbox", { name: "تلفن" }).fill("0750");
  await page.getByTestId("form-save").click();
  await said(page, "حساب با موفقیت ایجاد شد.");

  // the preview keeps a fixed list of two companies, so view and delete use the second one
  await page.getByRole("button", { name: /^مشاهده: .*\(old\)/ }).click();
  await said(page, "اطلاعات حساب");
  await page.getByRole("button", { name: "بازگشت" }).click();
  await page.getByRole("button", { name: /^حذف: .*\(old\)/ }).click();
  await page.getByTestId("ask-delete").getByRole("button", { name: "حذف" }).click();
  await said(page, "حساب با موفقیت حذف شد.");
  await expect(page.getByTestId("companies-table")).not.toContainText("(old)");

  await page.getByRole("button", { name: /^ویرایش:/ }).click();
  await page.getByRole("textbox", { name: "شماره ثبت" }).fill("R-12");
  await page.getByTestId("form-save").click();
  await said(page, "حساب با موفقیت به‌روزرسانی شد.");
  await page
    .getByRole("button", { name: /^مشاهده:/ })
    .first()
    .click();
  await said(page, "R-12");
});

test("an account address that leads nowhere says so", async ({ page }) => {
  await open(page, "/settings/companies/none");
  await expect(page.getByRole("button", { name: "بازگشت" })).toBeVisible();
});

test("the settings pages, one at a time", async ({ page }) => {
  await open(page, "/settings");
  await expect(page.getByTestId("classic-general")).toBeVisible();
  await page.getByRole("textbox", { name: "تلفن" }).fill("0750 000");
  await page.getByTestId("form-save").click();
  await said(page, "تنظیمات کلی با موفقیت ذخیره شد.");

  await open(page, "/settings/rates");
  await page.getByRole("textbox", { name: /نرخ تبدیل دلار/ }).fill("1310");
  await page.getByTestId("form-save").click();
  await said(page, "نرخ دلار ذخیره شد.");

  await open(page, "/settings/print");
  await page.getByRole("checkbox", { name: "نمایش مهر" }).click();
  await page.getByTestId("form-save").click();
  await said(page, "تنظیمات چاپ با موفقیت ذخیره شد.");

  await open(page, "/settings/sms");
  await page.getByRole("checkbox", { name: "یادآوری سررسید فاکتور" }).click();
  await page.getByTestId("sms-pattern-due_soon").fill("abc123");
  await page.getByTestId("form-save").click();
  await said(page, "تنظیمات پیامک با موفقیت ذخیره شد.");

  await open(page, "/close");
  await expect(page.getByTestId("classic-years")).toContainText("(فعال در نشست)");

  await open(page, "/settings/backup");
  await page.getByTestId("restore-go").click();
  await said(page, "فایل را انتخاب کنید، تیک تأیید را بزنید و RESTORE را وارد کنید.");

  await open(page, "/settings/account");
  await page.getByLabel("رمز عبور جدید", { exact: true }).fill("first-word-1");
  await page.getByLabel("تکرار رمز عبور جدید").fill("other-word-2");
  await said(page, "تکرار رمز عبور جدید یکسان نیست.");
});
