import { expect, test } from "@playwright/test";
import { newClient } from "./seed";

const today = new Date().toISOString().slice(0, 10);

/** The shop's books on the real server: a saved draft is posted from the screen and reaches the account book. */
test("a journal draft is posted and shows in the account book and reports", async ({ page, request, baseURL }) => {
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = newClient();
  const slug = `books-${tag}`;
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `${slug}@example.test`, password: `Pw-${tag}-books`, display_name: "Shop Owner" },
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
  await cap("sb_ledger.journal.draft_save", {
    date: today,
    memo: "draft of the day",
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

  await page.goto("/journal/new");
  const drafts = page.getByTestId("journal-drafts");
  await expect(drafts).toContainText("draft of the day");
  await drafts.getByTestId("journal-draft-post").click();
  await page.getByTestId("journal-draft-yes").click();
  await expect(drafts).toHaveCount(0);

  await page.goto(`/ledger?account=${cash.id}`);
  await expect(page.getByTestId("ledger-closing")).toContainText("2,500");
  await expect(page.getByRole("cell", { name: "draft of the day" })).toBeVisible();

  await page.goto("/reports/profit_loss");
  await expect(page.getByTestId("report-table")).toContainText("E2E income");
  await page.goto("/reports/account_balances");
  await expect(page.getByTestId("report-table")).toContainText("E2E cash");
});
