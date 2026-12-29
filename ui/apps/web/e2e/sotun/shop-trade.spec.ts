import { expect, test } from "@playwright/test";
import { newClient } from "./seed";

/** A new shop on the real server: a quotation turns into a sale, and freight goes into a purchase. */
test("a quotation becomes a sale and freight is added to a purchase", async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = newClient();
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `tr-${tag}@example.test`, password: `Pw-${tag}-tr`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  const slug = `tr-${tag}`;
  expect((await request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const state = await request.storageState();
  await page.context().addCookies(state.cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);

  await page.goto("/setup");
  await page.getByTestId("setup-company").fill("Test Shop");
  const edition = page.getByTestId("setup-edition-inventory");
  while (!(await edition.isVisible())) {
    await page.getByTestId("setup-next").click();
    await page.waitForTimeout(700);
  }
  await edition.click();
  const done = page.getByTestId("setup-open");
  while (!(await done.isVisible())) {
    await page.getByTestId("setup-next").click();
    await page.waitForTimeout(700);
  }
  await done.click();

  await page.goto("/items");
  await page.getByTestId("item-new").first().click();
  const panel = page.getByTestId("item-dialog");
  await panel.getByLabel("نام", { exact: false }).first().fill("چای");
  await panel.getByLabel("قیمت فروش").fill("120000");
  await panel.getByLabel("قیمت خرید").fill("90000");
  await panel.getByLabel("موجودی فعلی").fill("10");
  await panel.getByRole("button", { name: "ذخیره" }).click();
  await expect(panel).toHaveCount(0);

  const addTea = async () => {
    await page.getByTestId("goods-search").fill("چای");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("line-0-qty")).toBeVisible();
    // a toman shop: a freshly loaded form is in the company's money, not the app's starting one
    await expect(page.getByTestId("invoice-summary")).toContainText("تومان");
    await expect(page.getByTestId("invoice-summary")).not.toContainText("دینار");
  };

  await page.goto("/sales/new");
  await addTea();
  await page.getByTestId("invoice-save-draft").click();
  await expect(page.getByTestId("invoice-share")).toBeVisible();
  await page.getByTestId("invoice-make-final").click();
  const finalize = page.getByTestId("shop-finalize");
  await finalize.locator('button[type="submit"]').click();
  await expect(finalize).toHaveCount(0);
  await expect(page.getByTestId("invoice-moves")).toContainText("خروج");

  await page.goto("/purchases/new");
  await addTea();
  await page.getByTestId("invoice-extra-add").click();
  await page.getByTestId("invoice-extra-amount").fill("7000");
  await page.getByTestId("invoice-post").click();
  await expect(page.getByTestId("invoice-moves")).toContainText("ورود");
  await expect(page.getByRole("cell", { name: "هزینه‌های جانبی" })).toBeVisible();
});
