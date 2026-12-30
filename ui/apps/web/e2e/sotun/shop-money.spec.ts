import { expect, test } from "@playwright/test";
import { newClient } from "./seed";

/** A shop's money on the real server: a receipt and its correction, an expense, and the counted drawer. */
test("a shop takes money, corrects it, pays the rent and closes the drawer", async ({ page, request, baseURL }) => {
  test.setTimeout(180_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const slug = `money-${tag}`;
  const headers = newClient();
  const post = async (url: string, data: unknown) => {
    const res = await request.post(url, { headers, data });
    expect(res.ok(), `${url} ${await res.text()}`).toBe(true);
    return res.json();
  };
  await post("/api/v1/auth/signup", { email: `${slug}@example.test`, password: `Pw-${tag}-mn`, display_name: "Owner" });
  await post("/api/v1/tenants", { slug, name: slug });
  const cap = (id: string, input: unknown) => post(`/api/v1/t/${slug}/cap/${id}`, input);
  await cap("sb_setup.setup.complete", {
    company: { name: slug, city: "Erbil" },
    profile: { preset: "krg", currency: "IQD", second_currency: "USD", calendar: "gregorian", rounding_minor: "250" },
    edition_profile: "inventory",
  });
  await cap("sb_party.party.create", { name: "Shop Buyer", kind: "customer" });
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "en");
  }, slug);

  await page.goto("/money");
  await page.getByTestId("money-receive").click();
  const dialog = page.getByTestId("payment-dialog");
  // typing asks the server; merely opening the box stays on "Searching" in the dev build
  await dialog.getByTestId("payment-party").fill("Shop");
  await page.getByRole("option", { name: /Shop Buyer/ }).click();
  await dialog.getByTestId("payment-amount").fill("75000");
  await page.keyboard.press("Control+s");
  await expect(dialog).toHaveCount(0);
  const lines = page.getByTestId("money-line");
  await lines.first().getByTestId("money-correct").click();
  await dialog.getByTestId("payment-amount").fill("60000");
  await page.keyboard.press("Control+s");
  await expect(dialog).toHaveCount(0);
  await expect(lines.first()).toContainText("60,000");
  await expect(lines).toHaveCount(2);

  await page.goto("/expenses");
  await page.getByTestId("shop-expense-new").click();
  const form = page.getByTestId("shop-expense-form");
  // Save does nothing until the boxes to pay from have loaded
  await expect(form.getByLabel("Paid from").locator("option").first()).toBeAttached();
  await form.getByTestId("expense-common-rent").click();
  await form.getByTestId("expense-amount").fill("10000");
  await form.locator('button[type="submit"]').click();
  await expect(page.getByTestId("expense-detail")).toContainText("10,000");

  await page.goto("/cash-count");
  const box = page.getByTestId("cash-box").first();
  await box.getByTestId("cashcount-total").fill("49000");
  await expect(box.getByTestId("cashcount-diff")).toContainText("50,000");
  await box.getByTestId("cashcount-save").click();
  await expect(box.getByTestId("cash-last")).toContainText("49,000");
});
