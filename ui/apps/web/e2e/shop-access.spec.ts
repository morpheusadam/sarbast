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

/** Open a screen as one of the restricted staff. */
async function openAs(page: Page, role: string, path: string) {
  await open(page, "/help");
  await page.evaluate((r) => localStorage.setItem("sarbast.mock.role", r), role);
  await page.goto(path);
}

test("staff see their own shortcuts on the home screen and none of the shop's money", async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const role of ["shop.seller", "shop.keeper"]) {
      await openAs(page, role, "/");
      await expect(page.getByTestId("home-tiles")).toBeVisible();
      await expect(page.getByTestId("phone-numbers")).toHaveCount(0);
      await expect(page.locator('main a[href="/money"]:not([data-testid="home-tiles"] a)')).toHaveCount(0);
    }
  }
});

test("a seller is not offered what the server refuses", async ({ page }) => {
  await openAs(page, "shop.seller", "/money");
  await expect(page.getByTestId("money-receive")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("PY-");
  for (const id of ["money-pay", "money-transfer", "money-account-add", "money-void"])
    await expect(page.getByTestId(id)).toHaveCount(0);
  await page.goto("/items");
  await expect(page.getByTestId("item-new")).toHaveCount(0);
  await page.goto("/contacts");
  await expect(page.getByTestId("contact-new")).toBeVisible();
  await expect(page.getByTestId("party-transfer-open")).toHaveCount(0);
});

test("a storekeeper adds goods without a price paid or opening stock", async ({ page }) => {
  await openAs(page, "shop.keeper", "/items");
  await page.getByTestId("item-new").click();
  await expect(page.getByTestId("item-cost-note")).toBeVisible();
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
