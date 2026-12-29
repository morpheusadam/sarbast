import { expect, type Page, test } from "@playwright/test";
import { openApp } from "./helpers";

/** Who is at the counter: the lock screen, the staff's jobs, the keys. */
const open = (page: Page, path: string) => openApp(page, "fa", path, "light", "inventory");

test("the lock screen opens only with the right password", async ({ page }) => {
  await open(page, "/lock");
  await page.locator("#lock-password").fill("0000");
  await page.getByTestId("lock-submit").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator("#lock-password").fill("demo1234");
  await page.getByTestId("lock-submit").click();
  await expect(page).not.toHaveURL(/\/lock/);
});

test("a locked app stays locked when the address is changed", async ({ page }) => {
  await open(page, "/lock");
  await expect(page.locator("#lock-password")).toBeVisible();
  await page.goto("/items");
  await expect(page).toHaveURL(/\/lock/);
});

test("the owner invites by job, makes a key that is shown once and revokes it", async ({ page }) => {
  await open(page, "/settings/users");
  await expect(page.getByTestId("invite-roles").getByRole("radio")).toHaveCount(5);

  await open(page, "/settings/account");
  const panel = page.getByTestId("api-keys");
  await panel.locator("#key-name").fill("پشتیبان شبانه");
  await panel.getByTestId("key-form").locator('button[type="submit"]').click();
  await expect(panel.locator("#key-secret")).not.toHaveValue("");
  await expect(panel.getByTestId("key-list")).toContainText("پشتیبان شبانه");
  await panel.getByTestId("key-list").getByRole("button").click();
  await page.getByTestId("key-revoke-confirm").click();
  await expect(panel.getByTestId("key-empty")).toBeVisible();
});

test("a seller has only their own settings", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("sarbast.mock.role", "shop.seller"));
  // the init script of openApp clears the store first, so the role is set again after it
  await open(page, "/settings/account");
  await page.evaluate(() => localStorage.setItem("sarbast.mock.role", "shop.seller"));
  await page.reload();
  await expect(page.getByTestId("settings-account")).toBeVisible();
  await page.goto("/settings/users");
  await expect(page.getByTestId("invite-form")).toHaveCount(0);
});

test("a viewer is shown no stock value and no value report", async ({ page }) => {
  const viewer = () => localStorage.setItem("sarbast.mock.role", "stock.viewer");
  await page.addInitScript(viewer);
  await open(page, "/warehouses");
  await page.evaluate(viewer);
  await page.reload();
  await expect(page.getByTestId("warehouse-list")).toBeVisible();
  await expect(page.getByTestId("warehouse-list").getByText("ارزش موجودی")).toHaveCount(0);
  await page.goto("/reports");
  await expect(page.locator('a[href*="/reports/stock_movement"]').first()).toBeVisible();
  await expect(page.locator('a[href*="/reports/stock_valuation"]')).toHaveCount(0);
});
