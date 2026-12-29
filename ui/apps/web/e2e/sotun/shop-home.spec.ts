import { expect, test } from "@playwright/test";
import { newClient } from "./seed";

/** A new shop on the real server: empty home, then the sample shop, then its figures from the books. */
test("a new shop opens its sample shop and reads its figures", async ({ page, request, baseURL }) => {
  test.setTimeout(420_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = newClient();
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `home-${tag}@example.test`, password: `Pw-${tag}-home`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  const slug = `home-${tag}`;
  expect((await request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const state = await request.storageState();
  await page.context().addCookies(state.cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);

  await page.goto("/setup");
  await page.getByTestId("setup-company").fill("Home Test Shop");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-edition-inventory").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-open").click();

  await expect(page.getByTestId("shop-welcome")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("shop-sample").click();
  await expect(page.getByTestId("sample-banner")).toBeVisible({ timeout: 60_000 });
  // the sample is made call by call, then the page reloads with it
  await expect(page.getByTestId("shop-counts")).toContainText("۶۰", { timeout: 300_000 });
  await expect(page.getByTestId("sample-filling")).toBeHidden({ timeout: 60_000 });
  await expect(page.getByTestId("tile-sales")).not.toContainText("NaN");
  await expect(page.getByTestId("chart-months")).toBeVisible();
  await page.screenshot({ path: "test-results/shop-home.png", fullPage: true });
});
