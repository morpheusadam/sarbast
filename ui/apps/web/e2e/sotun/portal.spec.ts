import { expect, type Page, test } from "@playwright/test";
import { newClient } from "./seed";

/** The whole round on the real server: a link, the customer's page on a phone, a reported payment, its receipt. */
test("a customer reports a payment and the owner books it", async ({ page, browser, request, baseURL }) => {
  test.setTimeout(240_000);
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = newClient();
  const signup = await request.post("/api/v1/auth/signup", {
    headers,
    data: { email: `pt-${tag}@example.test`, password: `Pw-${tag}-pt`, display_name: "Shop Owner" },
  });
  expect(signup.ok()).toBe(true);
  const slug = `pt-${tag}`;
  expect((await request.post("/api/v1/tenants", { headers, data: { slug, name: slug } })).ok()).toBe(true);
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto(baseURL ?? "/");
  await page.evaluate((s) => {
    localStorage.setItem("sarbast.sotun.workspace", s);
    localStorage.setItem("sarbast.locale", "fa");
  }, slug);

  // a shop taken over from Zhmeryar comes with customers, invoices and a claim already waiting
  await page.goto("/setup");
  await page.getByTestId("setup-company").fill("Test Shop");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-edition-inventory").click();
  await page.getByTestId("setup-zhmeryar").click();
  await page.getByTestId("import-file").setInputFiles("../../../server/crates/sarbast-import/tests/data/shop.sql");
  await expect(page.getByTestId("import-preview")).toBeVisible();
  if (await page.getByTestId("import-rate").count()) await page.getByTestId("import-rate").fill("95000");
  await page.getByTestId("import-start").click();
  await expect(page.getByTestId("import-done")).toBeVisible({ timeout: 180_000 });
  await page.getByTestId("import-open").click();

  await page.goto("/portal");
  await expect(page.getByTestId("portal-claim")).toHaveCount(1);
  await page.getByTestId("portal-address").fill(baseURL ?? "");
  await page.getByTestId("portal-address-save").click();
  await page.getByTestId("portal-signup-new").click();
  const join = (await page.getByTestId("portal-url").textContent()) ?? "";
  await page.screenshot({ path: "test-results/portal-owner.png", fullPage: true });

  // a customer of the shop
  await page.goto("/contacts");
  // by the name: a click in the middle of a row can land on its phone link
  await page.locator("tbody tr").filter({ hasText: "بدهکار" }).first().locator('a[href^="/contacts/"]').click();
  await page.getByTestId("portal-link").click();
  await page.getByTestId("portal-link-dialog").getByRole("button", { name: "ساختن پیوند" }).click();
  const link = (await page.getByTestId("portal-url").textContent()) ?? "";
  await expect(page.getByRole("img", { name: "کد QR پیوند" })).toBeVisible();
  await page.screenshot({ path: "test-results/portal-link.png" });

  const phone = async (url: string, name: string, colorScheme: "light" | "dark", act?: (p: Page) => Promise<void>) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
    const p = await context.newPage();
    await p.goto(url);
    await act?.(p);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await p.screenshot({ path: `test-results/portal-${name}.png`, fullPage: true });
    await context.close();
  };

  await phone(join, "join", "light", async (p) => {
    await p.locator('input[name="name"]').fill("مشتری تازه");
    await p.locator('input[name="mobile"]').fill("09350000099"); // a number the imported shop does not have
    await p.locator("form button").click();
    await expect(p).not.toHaveURL(/\/c\/join\//);
    await p.screenshot({ path: "test-results/portal-waiting.png", fullPage: true });
  });
  await phone(link, "account-before", "light");
  await phone(link, "account-after-claim", "dark", async (p) => {
    await p.locator("#pay > summary").click();
    await p.locator('select[name="target"]').selectOption({ index: 0 });
    await p.locator('input[name="amount"]').fill("1");
    await p.locator('input[name="reference"]').fill("E2E-1");
    await p.locator("#pay button.wide").click();
    await expect(p).toHaveURL(/done=1/);
  });
  await phone(link, "invoice", "light", async (p) => {
    await p.locator('a[href*="/i/"]').first().click();
  });

  await page.goto("/portal");
  await expect(page.getByTestId("portal-claim")).toHaveCount(2);
  // two customers came waiting with the imported shop, the third just joined
  await expect(page.getByTestId("portal-signup")).toHaveCount(3);
  const joined = page.getByTestId("portal-signup").filter({ hasText: "مشتری تازه" });
  await page.getByTestId("portal-claim").filter({ hasText: "E2E-1" }).getByTestId("portal-claim-accept").click();
  await page.getByTestId("portal-accept-dialog").getByRole("button", { name: "تأیید" }).click();
  await expect(page.getByTestId("portal-claim")).toHaveCount(1);
  await joined.getByTestId("portal-signup-accept").click();
  await page.getByTestId("portal-signup-dialog").getByRole("button", { name: "تأیید" }).click();
  await expect(joined).toHaveCount(0);
  await expect(page.getByTestId("portal-signup")).toHaveCount(2);
  await phone(link, "account-accepted", "light");
});
