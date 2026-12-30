import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

test("the shop menu has the old program's rows, and invoices and banks have their pages", async ({
  page,
}, testInfo) => {
  await openApp(page, "fa", "/", "light", "inventory", "simple");
  const menu = page.getByTestId("profile-menu");
  await expect(menu.locator("li a, li li button")).toHaveCount(25);
  await page.screenshot({ path: testInfo.outputPath("menu.png") });

  await menu.getByRole("link", { name: "فاکتورها" }).click();
  await page.getByTestId("invoices-purchase").click();
  await expect(page).toHaveURL(/\/purchases$/);
  await expect(menu.getByRole("link", { name: "فاکتورها" })).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: testInfo.outputPath("invoices.png") });

  await menu.getByRole("link", { name: "بانک‌ها و صندوق‌ها" }).click();
  await expect(page.getByTestId("money-accounts")).toBeVisible();
  await expect(page.getByTestId("money-receive")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("banks.png") });
});
