import { expect, test } from "@playwright/test";

const lastYear = new Date().getUTCFullYear() - 1;

/** The shop's fiscal years on the real server: closing a day is not closing the year. */
test("an ended year is still closed from the screen after a later day was closed", async ({
  page,
  request,
  baseURL,
}) => {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = { "x-sotun": "1" };
  const slug = `years-${tag}`;
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `${slug}@example.test`, password: `Pw-${tag}-years`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  expect((await request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  const cap = async <T>(id: string, data: unknown): Promise<T> => {
    const r = await request.post(`/api/v1/t/${slug}/cap/${id}`, { headers, data });
    expect(r.ok(), await r.text()).toBe(true);
    return (await r.json()) as T;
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
  const account = (code: string, name: string, type: string) =>
    cap<{ id: string }>("sb_ledger.account.save", { code, name, type });
  const cash = await account("E2E-CASH", "E2E cash", "asset");
  const income = await account("E2E-INC", "E2E income", "income");
  await cap("sb_ledger.journal.post", {
    date: `${lastYear}-05-01`,
    memo: "last year's sale",
    lines: [
      { account_id: cash.id, debit_minor: "2500", credit_minor: "0" },
      { account_id: income.id, debit_minor: "0", credit_minor: "2500" },
    ],
  });

  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "en");
  }, slug);

  await page.goto("/close");
  const years = page.getByTestId("close-years");
  await page.getByTestId("close-day").click();
  await expect(years.getByText("Not closed yet")).toBeVisible();
  await years.getByTestId(`year-close-${lastYear}-01-01`).click();
  await page.getByTestId("year-close-confirm").click();
  await expect(years.getByTestId(`year-close-${lastYear}-01-01`)).toHaveCount(0);

  const list = await cap<{ years: { from: string; closed: boolean; closing_due: boolean }[] }>(
    "sb_ledger.year.list",
    {},
  );
  expect(list.years.find((y) => y.from === `${lastYear}-01-01`)).toMatchObject({ closed: true, closing_due: false });
});
