import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";

test("a new account goes straight to the setup, locks with its password and signs out", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const password = "first-run-pass-for-e2e-1";
  // same stored language as the other specs, without their session
  const ctx = await browser.newContext({ storageState: STORAGE_STATE, baseURL });
  await ctx.clearCookies();
  await ctx.addInitScript(() => {
    if (!sessionStorage.getItem("e2e-fresh")) {
      localStorage.removeItem("sarbast.sotun.workspace");
      sessionStorage.setItem("e2e-fresh", "1");
    }
  });
  const page = await ctx.newPage();
  await page.goto("/");
  await page.getByTestId("login-switch").click();
  await page.locator("#login-name").fill("Nima Test");
  await page.locator("#login-email").fill(`first-${Date.now()}@example.test`);
  await page.locator("#login-password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/setup/);

  await page.goto("/lock");
  await page.locator("#lock-password").fill("not-the-password");
  await page.getByTestId("lock-submit").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator("#lock-password").fill(password);
  await page.getByTestId("lock-submit").click();
  await expect(page).not.toHaveURL(/\/lock/);

  await page.goto("/lock");
  await page.getByRole("button", { name: "Sign out" }).click();
  // both are full page loads, which the dev server serves module by module
  const loaded = { timeout: 30_000 };
  await expect(page.locator("#login-email")).toBeVisible(loaded);
  await page.reload();
  await expect(page.locator("#login-email")).toBeVisible(loaded);
  await ctx.close();
});

test("a key is made, shown once and revoked", async ({ browser, baseURL }) => {
  // several full page loads, which the dev server serves module by module
  test.setTimeout(180_000);
  const page = await (await browser.newContext({ storageState: STORAGE_STATE, baseURL })).newPage();
  await page.goto("/settings/account");
  const panel = page.getByTestId("api-keys");
  const name = `e2e key ${Date.now()}`;
  await panel.locator("#key-name").fill(name);
  await panel.getByTestId("key-form").locator('button[type="submit"]').click();
  await expect(panel.locator("#key-secret")).not.toHaveValue("");
  const row = panel.getByTestId("key-list").locator("li").filter({ hasText: name });
  await row.getByRole("button", { name: "Revoke" }).click();
  await page.getByTestId("key-revoke-confirm").click();
  await expect(row).toHaveCount(0);
});
