import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

const line = (page: Page, n: number) => page.getByTestId(`journal-line-${n}`);

async function fillLine(page: Page, n: number, who: number, amount: string) {
  await line(page, n).getByLabel("طرف حساب").selectOption({ index: who });
  await line(page, n).getByLabel("مبلغ").fill(amount);
}

test("an accounting entry is drafted, viewed, edited, approved and voided", async ({ page }) => {
  await openApp(page, "fa", "/journal", "light", "inventory", "simple");
  await page.getByTestId("journal-add").click();
  await expect(page).toHaveURL(/\/journal\/new$/);

  await fillLine(page, 0, 1, "1000");
  await fillLine(page, 1, 2, "900");
  await page.getByLabel("شرح سند").fill("سند آزمایشی");
  await page.getByTestId("form-save").click();
  await expect(page.getByText("جمع بدهکار و بستانکار باید برابر باشد.")).toBeVisible();
  await line(page, 1).getByLabel("مبلغ").fill("1000");
  await page.getByTestId("form-save").click();
  await expect(page.getByTestId("classic-entry")).toContainText("پیش‌نویس");

  await page.getByRole("button", { name: "ویرایش" }).click();
  await page.getByLabel("شرح سند").fill("سند ویرایش‌شده");
  await page.getByTestId("form-save").click();
  await expect(page.getByTestId("classic-entry")).toContainText("سند ویرایش‌شده");

  await page.getByRole("button", { name: /^تایید/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "تایید" }).click();
  await expect(page.getByTestId("classic-entry")).toContainText("تایید شده");

  await page.getByRole("button", { name: "ابطال" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ابطال" }).click();
  await expect(page.getByTestId("classic-entry")).toContainText("ابطال شده");

  await page.getByRole("button", { name: "بازگشت به لیست" }).click();
  await page.getByTestId("journal-add").click();
  await fillLine(page, 0, 1, "5");
  await fillLine(page, 1, 2, "5");
  await page.getByTestId("form-save").click();
  await expect(page.getByTestId("classic-entry")).toBeVisible();
  await page.getByRole("button", { name: "حذف" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف" }).click();
  await expect(page).toHaveURL(/\/journal$/);

  await page.goto("/journal/nothing");
  await expect(page.getByRole("button", { name: "بازگشت" })).toBeVisible();
});

test("each report of the menu shows its own simple page", async ({ page }) => {
  await openApp(page, "fa", "/reports/trial_balance", "light", "inventory", "simple");
  for (const [path, id] of [
    ["/reports/trial_balance", "classic-trial-balance"],
    ["/reports/daybook", "classic-daybook"],
    ["/reports/profit_loss", "classic-profit"],
    ["/reports/account_balances", "classic-balances"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByTestId(id).getByRole("table")).toBeVisible();
  }
  await page.goto("/ledger");
  await page.getByTestId("ledger-bank").selectOption({ index: 1 });
  await page.getByTestId("report-show").click();
  await expect(page.getByTestId("classic-ledger")).toContainText("موجودی نهایی");
});
