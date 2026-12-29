import { expect, test } from "@playwright/test";

/** The shop's goods against the real server: list, bulk prices, a customer's price on a sale, labels, movements. */
test("a shop prices its goods, charges a wholesale customer and prints labels", async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = { "x-sotun": "1" };
  const slug = `st-${tag}`;
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `${slug}@example.test`, password: `Pw-${tag}-st`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  expect((await request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const cap = async (id: string, data: unknown) => {
    const answer = await request.post(`/api/v1/t/${slug}/cap/${id}`, { headers, data });
    expect(answer.ok(), `${id}: ${await answer.text()}`).toBe(true);
  };
  await cap("sb_setup.setup.complete", {
    company: { name: slug, city: "Erbil" },
    profile: {
      preset: "krg",
      currency: "IQD",
      second_currency: "USD",
      calendar: "gregorian",
      weight_unit: "gram",
      mithqal_grams: "4.608",
      rounding_minor: "250",
      tax_rate_pct: "0",
    },
    edition_profile: "inventory",
  });
  await cap("sb_stock.item.create", { name: "Tea", price_minor: "1000", wholesale_price_minor: "750" });
  await cap("sb_party.party.create", { name: "Kawa", kind: "customer" });

  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);

  await page.goto("/items");
  await expect(page.getByTestId("item-table")).toContainText("Tea", { timeout: 45_000 });

  await page.goto("/prices");
  await page.getByTestId("price-value").fill("50");
  await page.getByTestId("price-preview").click();
  await page.getByTestId("price-apply").click();
  await expect(page.getByTestId("price-batches")).toBeVisible();
  const customers = page.getByTestId("price-customers");
  await customers.getByRole("combobox").first().click();
  await page.locator('[role="option"]').filter({ hasText: "Kawa" }).click();
  await customers.getByRole("button", { name: "افزودن" }).click();
  await expect(customers.locator("li")).toContainText("Kawa");

  await page.goto("/sales/new");
  await page.getByTestId("invoice-party").fill("Kawa");
  await page.locator('[role="option"]').first().click();
  await page.getByTestId("goods-search").fill("Tea");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("line-0-price")).toHaveValue(/۷۵۰|750/);

  await page.goto("/labels");
  await page.getByTestId("labels-search").fill("Tea");
  await page.getByRole("button", { name: /Tea/ }).first().click();
  await expect(page.getByTestId("labels-list")).toContainText("Tea", { timeout: 45_000 });
  await page.getByTestId("labels-no-barcode").getByRole("button").click();
  await expect(page.getByTestId("labels-preview")).toContainText("200000000001");
});
