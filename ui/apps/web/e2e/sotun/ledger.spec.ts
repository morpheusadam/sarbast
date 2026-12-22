import { readFileSync } from "node:fs";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const slug = () => (JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string }).slug;
const today = new Date().toISOString().slice(0, 10);
const headers = { "x-sotun": "1", "content-type": "application/json" };

async function json<T>(r: Awaited<ReturnType<APIRequestContext["get"]>>): Promise<T> {
  expect(r.ok(), `${r.url()} -> ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

/** Find a ledger account by code, or make it with the domain command (generic ledger writes are forbidden). */
async function ensureAccount(req: APIRequestContext, fields: { code: string; name: string; type: string }) {
  const base = `/api/v1/t/${slug()}`;
  const found = await json<{ items: { id: string }[] }>(
    await req.get(`${base}/ledger/account`, {
      params: { filter: JSON.stringify({ code: fields.code }), limit: "1" },
      headers,
    }),
  );
  if (found.items[0]) return found.items[0].id;
  return (await json<{ id: string }>(await req.post(`${base}/cap/sb_ledger.account.save`, { data: fields, headers })))
    .id;
}

test.describe("ledger screens against the real backend", () => {
  test.use({ storageState: STORAGE_STATE });

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: STORAGE_STATE, baseURL: test.info().project.use.baseURL });
    const req = ctx.request;
    const units = await json<{ items: unknown[] }>(
      await req.get(`/api/v1/t/${slug()}/ledger/unit`, {
        params: { filter: JSON.stringify({ kind: "currency" }), limit: "1" },
        headers,
      }),
    );
    if (units.items.length === 0) {
      await json(
        await req.post(`/api/v1/t/${slug()}/cap/sb_ledger.unit.save`, {
          data: { code: "IQD", name: "Iraqi dinar", scale: 0, active: true },
          headers,
        }),
      );
    }
    const cash = await ensureAccount(req, { code: "E2E-CASH", name: "E2E cash", type: "asset" });
    const sales = await ensureAccount(req, { code: "E2E-SALES", name: "E2E sales", type: "income" });
    await json(
      await req.post(`/api/v1/t/${slug()}/cap/sb_ledger.journal.post`, {
        data: {
          date: today,
          memo: "e2e sale",
          lines: [
            { account_id: cash, debit_minor: "2500", credit_minor: "0" },
            { account_id: sales, debit_minor: "0", credit_minor: "2500" },
          ],
        },
        headers,
      }),
    );
    await ctx.close();
  });

  test("the chart of accounts shows the posted balance", async ({ page }) => {
    await page.goto("/accounts");
    await expect(page.getByRole("heading", { name: "Chart of accounts" }).first()).toBeVisible();
    const row = page.getByTestId("account-tree").getByRole("row", { name: /E2E cash/ });
    await expect(row).toContainText("2,500");
  });

  test("the trial balance lists the account", async ({ page }) => {
    await page.goto("/reports/trial_balance");
    await expect(page.getByRole("cell", { name: "E2E cash" }).first()).toBeVisible();
  });

  test("the daybook lists the posted voucher", async ({ page }) => {
    await page.goto("/reports/daybook");
    await expect(page.getByRole("cell", { name: "e2e sale" }).first()).toBeVisible();
  });

  test("closing the day moves the business date", async ({ page }) => {
    await page.goto("/close");
    await expect(page.getByRole("heading", { name: "Close day & period" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Close the day" }).click();
    await expect(page.getByText(/Day closed\. Business date is now/)).toBeVisible();
  });
});
