import { expect, test } from "@playwright/test";
import { STORAGE_STATE } from "./global-setup";
import { newClient } from "./seed";

test("a new account goes straight to the setup, locks with its password and signs out", async ({
  browser,
  baseURL,
}) => {
  // several full page loads, and it runs first: the dev server is still cold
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
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ storageState: STORAGE_STATE, baseURL });
  // keys belong to the shop edition, and the shared company is a gold one
  const slug = `keys-${Date.now().toString(36)}`;
  const headers = newClient();
  const signup = await ctx.request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `${slug}@example.test`, password: `Pw-${slug}-keys`, display_name: "Owner" },
  });
  expect(signup.ok(), await signup.text()).toBe(true);
  expect((await ctx.request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const setup = await ctx.request.post(`/api/v1/t/${slug}/cap/sb_setup.setup.complete`, {
    headers,
    data: {
      company: { name: slug, city: "Erbil" },
      profile: { preset: "krg", currency: "IQD", second_currency: "USD", calendar: "gregorian", rounding_minor: "250" },
      edition_profile: "inventory",
    },
  });
  expect(setup.ok(), await setup.text()).toBe(true);
  await ctx.addInitScript((s) => localStorage.setItem("sarbast.sotun.workspace", s), slug);
  const page = await ctx.newPage();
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
