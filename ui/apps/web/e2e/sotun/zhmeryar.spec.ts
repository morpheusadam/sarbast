import { expect, test } from "@playwright/test";
import { newClient } from "./seed";

const DATA = "../../../server/crates/sarbast-import/tests/data";

/** A shop owner's first hour: sign up, choose the Zhmeryar file, and find the same balances in Sarbast. */
for (const file of ["shop-export.jsonl.gz", "shop.sql"])
  test(`first setup takes over a whole Zhmeryar shop from ${file}`, async ({ page, request, baseURL }) => {
    test.setTimeout(240_000);
    const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const headers = newClient();
    const signup = await request.post("/api/v1/auth/signup", {
      headers,
      data: { email: `zh-${tag}@example.test`, password: `Pw-${tag}-zh`, display_name: "Shop Owner" },
    });
    expect(signup.ok()).toBe(true);
    const slug = `zh-${tag}`;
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
    await page.getByTestId("setup-next").click();
    await page.getByTestId("setup-next").click();
    await page.getByTestId("setup-edition-inventory").click();
    await page.getByTestId("setup-zhmeryar").click();
    await page.getByTestId("import-file").setInputFiles(`${DATA}/${file}`);
    const preview = page.getByTestId("import-preview");
    await expect(preview).toBeVisible();
    if (await page.getByTestId("import-rate").count()) await page.getByTestId("import-rate").fill("95000");
    await page.getByTestId("import-start").click();
    await expect(page.getByTestId("import-done")).toContainText("همهٔ مانده‌ها با ژمیریار یکی است", {
      timeout: 180_000,
    });
    await page.screenshot({ path: `test-results/zhmeryar-${file}.png`, fullPage: true });
    await page.getByTestId("import-open").click();

    // the shop is open: its menu, its customers and its invoices
    await page.goto("/sales");
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await page.goto("/contacts");
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await page.screenshot({ path: `test-results/zhmeryar-contacts.png` });
  });
