import { expect, test } from "@playwright/test";

/** A shop on the real server: a foreign sale starts on the owner's own rate and asks no live feed. */
test("a foreign sale of a shop takes the saved rate and asks nothing from the internet", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const slug = `rate-${tag}`;
  const headers = { "x-sotun": "1" };
  const post = async (url: string, data: unknown) => {
    const res = await request.post(url, { headers, data });
    expect(res.ok(), `${url} ${await res.text()}`).toBe(true);
    return res.json();
  };
  await post("/api/v1/auth/signup", { email: `${slug}@example.test`, password: `Pw-${tag}-rt`, display_name: "Owner" });
  await post("/api/v1/tenants", { slug, name: slug });
  const cap = (id: string, input: unknown) => post(`/api/v1/t/${slug}/cap/${id}`, input);
  await cap("sb_setup.setup.complete", {
    company: { name: slug, city: "Erbil" },
    profile: { preset: "krg", currency: "IQD", second_currency: "USD", calendar: "gregorian", rounding_minor: "250" },
    edition_profile: "inventory",
  });
  await cap("sb_money.rate.set", { code: "USD", rate: "1450" });
  await cap("sb_stock.item.create", {
    name: "Tea",
    code: "T1",
    category: "",
    unit: "piece",
    price_minor: "120000",
    cost_minor: "90000",
    reorder_level: "0",
    barcode: "",
    opening_qty: "10",
  });
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "en");
  }, slug);
  const live: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("sb_money.rate.quote") && /"live"\s*:\s*true/.test(r.postData() ?? "")) live.push(r.url());
  });

  await page.goto("/sales/new");
  await page.getByTestId("goods-search").fill("Tea");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("line-0-qty")).toBeVisible();
  await page.getByTestId("currency-chip").first().selectOption("USD");
  // an empty field takes the company's own rate, shown in it, and nothing was fetched
  await expect(page.getByTestId("fx-rate")).toHaveAttribute("placeholder", "1450");
  await expect(page.getByTestId("fx-rate")).toHaveValue("");
  await expect(page.getByTestId("fx-source")).toContainText("Rate table");
  await expect(page.getByTestId("fx-live")).not.toBeChecked();

  await page.goto("/settings/market");
  await expect(page.getByTestId("live-rates")).toBeVisible();
  await expect(page.locator('[data-testid^="market-card-"]')).toHaveCount(0);
  await expect(page.getByTestId("market-refresh")).toHaveCount(0);
  await expect(page.getByTestId("pref-fx.defaultMode")).toHaveValue("manual");
  expect(live).toEqual([]);
});
