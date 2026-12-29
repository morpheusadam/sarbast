import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Text messages, backups and delete questions of the Sales & Inventory edition, in Persian. */
test("a message text is changed and the customer's version is previewed", async ({ page }) => {
  await openApp(page, "fa", "/settings/sms", "light", "inventory");
  await expect(page.getByTestId("sms-panel")).toBeVisible();
  await page.getByTestId("sms-events").getByRole("button", { name: "تغییر متن" }).first().click();
  await expect(page.getByTestId("sms-preview")).toBeVisible();
});

test("without a panel a waiting message opens in the phone and is never called sent", async ({ page }) => {
  await openApp(page, "fa", "/messages", "light", "inventory");
  await expect(page.getByTestId("sms-mode")).toBeVisible();
  const row = page.getByTestId("sms-row").first();
  await expect(row.locator('a[href^="sms:"]')).toBeVisible();
  await page.getByRole("tab", { name: "فرستاده‌شده" }).click();
  await expect(page.getByTestId("sms-row").locator('a[href^="sms:"]')).toHaveCount(0);
});

test("a backup is kept with one tap and written in the history", async ({ page }) => {
  await openApp(page, "fa", "/settings/backup", "light", "inventory");
  await page.getByTestId("backup-keep").click();
  await expect(page.getByTestId("backup-history")).toContainText("پشتیبان گرفته شد");
});

test("deleting a list name asks first", async ({ page }) => {
  await openApp(page, "fa", "/settings/lists", "light", "inventory");
  const main = page.getByRole("main");
  await main.getByPlaceholder("عمده‌فروش").fill("بانک نمونه");
  await main.getByRole("button", { name: "افزودن به فهرست" }).click();
  await main
    .getByRole("button", { name: /بانک نمونه/ })
    .last()
    .click();
  await expect(page.getByTestId("ask-delete")).toBeVisible();
  await page.getByTestId("ask-delete").getByRole("button", { name: "انصراف" }).click();
  await expect(main.getByText("بانک نمونه")).toBeVisible();
});

test("the pattern names are shown and a stopped person gets no send button", async ({ page }) => {
  await openApp(page, "fa", "/settings/sms", "light", "inventory");
  await page.getByTestId("sms-events").getByRole("button", { name: "تغییر متن" }).first().click();
  await page.getByTestId("sms-pattern").fill("welcome-1");
  await expect(page.getByTestId("sms-slot-name")).toHaveAttribute("placeholder", /token10/);

  await openApp(page, "fa", "/messages", "light", "inventory");
  const row = page.getByTestId("sms-row").first();
  await row.getByRole("button", { name: "دیگر به این شخص پیام نده" }).click();
  await expect(row.locator('a[href^="sms:"]')).toHaveCount(0);
});

test("messages are stopped from the contact page, before any was written", async ({ page }) => {
  await openApp(page, "fa", "/messages", "light", "inventory");
  await page.getByTestId("sms-row").first().locator('a[href*="/contacts/"]').click();
  await page.getByRole("tab", { name: "مشخصات" }).click();
  const off = page.getByTestId("contact-no-texts");
  await off.click();
  await expect(off).toBeChecked();
});
