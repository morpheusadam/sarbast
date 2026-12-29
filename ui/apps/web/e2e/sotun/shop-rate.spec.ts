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
  await page.getByTestId("currency-chip").first().selectOption("USD");
  await expect(page.getByTestId("fx-rate")).toHaveValue("1450");
  await expect(page.getByTestId("fx-live")).not.toBeChecked();

  await page.goto("/settings/market");
  await expect(page.getByTestId("live-rates")).toBeVisible();
  await expect(page.locator('[data-testid^="market-card-"]')).toHaveCount(0);
  await expect(page.getByTestId("market-refresh")).toHaveCount(0);
  expect(live).toEqual([]);
});
