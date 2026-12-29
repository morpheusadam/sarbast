import { expect, test } from "@playwright/test";
import { newClient } from "./seed";

const DATA = "../../../server/crates/sarbast-import/tests/data";

/** People against the real server: the books of an imported shop behind the list, the card and the reports. */
test("the shop's people, one person's page, the report and the follow-ups", async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = newClient();
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `pp-${tag}@example.test`, password: `Pw-${tag}-pp`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  const slug = `pp-${tag}`;
  expect((await request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);
  await page.goto("/setup");
  await page.getByTestId("setup-company").fill("Test Shop");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-edition-inventory").click();
  await page.getByTestId("setup-zhmeryar").click();
  await page.getByTestId("import-file").setInputFiles(`${DATA}/shop-export.jsonl.gz`);
  await expect(page.getByTestId("import-preview")).toBeVisible();
  if (await page.getByTestId("import-rate").count()) await page.getByTestId("import-rate").fill("95000");
  await page.getByTestId("import-start").click();
  await expect(page.getByTestId("import-done")).toBeVisible({ timeout: 180_000 });
  await page.getByTestId("import-open").click();

  await page.goto("/contacts");
  const rows = page.getByTestId("people-table").locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId("total-owes-us")).toBeVisible();
  await rows.first().locator("a").first().click();
  await expect(page.getByTestId("person-card")).toBeVisible();
  await page.getByRole("tab", { name: "اسناد" }).click();
  await expect(page.getByTestId("documents-kind")).toBeVisible();

  await page.goto("/contacts/debts");
  await expect(page.locator('[data-testid^="debts-"] table').first()).toBeVisible();
  await page.goto("/contacts/follow-ups");
  await expect(page.getByTestId("follow-screen")).toBeVisible();

  await page.goto("/contacts?new=1");
  await expect(page.getByTestId("contact-code")).not.toHaveValue("");
});
