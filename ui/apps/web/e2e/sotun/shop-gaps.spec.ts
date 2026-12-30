import { expect, test } from "@playwright/test";

/** The smaller flows that touch the books, on the real server. */
test("a shop pays by card, takes the file, deletes an unused account and reads its home", async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(600_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const slug = `gaps-${tag}`;
  const headers = { "x-sotun": "1" };
  const post = async (url: string, data: unknown) => {
    const res = await request.post(url, { headers, data });
    expect(res.ok(), `${url} ${await res.text()}`).toBe(true);
    return res.json();
  };
  await post("/api/v1/auth/signup", { email: `${slug}@example.test`, password: `Pw-${tag}-gp`, display_name: "Owner" });
  await post("/api/v1/tenants", { slug, name: slug });
  await post(`/api/v1/t/${slug}/cap/sb_setup.setup.complete`, {
    company: { name: slug, city: "Erbil" },
    profile: { preset: "krg", currency: "IQD", second_currency: "USD", calendar: "gregorian", rounding_minor: "250" },
    edition_profile: "inventory",
  });
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "en");
  }, slug);

  // the sample shop gives the home its invoices and debts
  await page.goto("/");
  await page.getByTestId("shop-sample").click({ timeout: 30_000 });
  await expect(page.getByTestId("shop-counts")).toContainText("60", { timeout: 300_000 });
  await expect(page.getByTestId("sample-filling")).toBeHidden({ timeout: 60_000 });

  await page.goto("/expenses");
  await page.getByTestId("shop-expense-new").click();
  const form = page.getByTestId("shop-expense-form");
  // Save does nothing until the boxes to pay from have loaded
  await expect(form.getByLabel("Paid from").locator("option").first()).toBeAttached();
  await form.getByTestId("expense-common-rent").click();
  await form.getByTestId("expense-amount").fill("10000");
  await form.getByTestId("expense-method").selectOption("card");
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("expense-detail")).toContainText("Card");
  await page.keyboard.press("Escape");
  const file = page.waitForEvent("download");
  await page.getByTestId("expense-export").click();
  expect((await file).suggestedFilename()).toBe("expenses.xlsx");

  await page.goto("/money");
  await page.getByTestId("money-account-add").click();
  const account = page.getByTestId("cash-account-form");
  await account.getByRole("textbox").first().fill("Spare box");
  await account.locator('button[type="submit"]').click();
  await expect(account).toHaveCount(0);
  await page.getByRole("button", { name: /: Spare box/ }).click();
  await page.getByTestId("cash-account-delete").click();
  await page.getByTestId("ask-delete").locator('button[type="submit"]').click();
  await expect(page.getByRole("button", { name: /: Spare box/ })).toHaveCount(0);

  await page.goto("/");
  await expect(page.getByTestId("tile-receivable")).toBeVisible();
  await expect(page.getByTestId("tile-payable")).toBeVisible();
  await expect(page.getByTestId("chart-money-flow")).toBeVisible();
  await expect(page.getByTestId("latest-invoices").getByRole("listitem")).toHaveCount(8);
});
