import { readFileSync } from "node:fs";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const slug = () => (JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string }).slug;
const HEADERS = { "x-sotun": "1", "content-type": "application/json" };

/** Find a record by one field, or create it. */
async function ensure(api: APIRequestContext, path: string, key: string, fields: Record<string, unknown>) {
  const base = `/api/v1/t/${slug()}/${path}`;
  const found = await api.get(base, { params: { filter: JSON.stringify({ [key]: fields[key] }), limit: "1" } });
  expect(found.ok(), await found.text()).toBe(true);
  const items = ((await found.json()) as { items?: { id: string }[] }).items ?? [];
  if (items[0]) return items[0].id;
  const made = await api.post(base, { headers: HEADERS, data: fields });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

async function cap(api: APIRequestContext, id: string, input: unknown) {
  const r = await api.post(`/api/v1/t/${slug()}/cap/${id}`, { headers: HEADERS, data: input });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

test.describe("money (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("a receipt posted on the backend shows on the money screen", async ({ page }) => {
    const api = page.request;
    const iqd = await ensure(api, "ledger/unit", "code", {
      code: "IQD",
      name: "Iraqi dinar",
      kind: "currency",
      scale: 0,
    });
    const keys: [string, string][] = [
      ["cash", "asset"],
      ["ar", "asset"],
      ["ap", "liability"],
    ];
    const acc: Record<string, string> = {};
    for (const [i, [key, type]] of keys.entries()) {
      acc[key] = await ensure(api, "ledger/account", "system_key", {
        code: `E${110 + i}`,
        name: key,
        type,
        system_key: key,
        unit: iqd,
      });
    }
    await ensure(api, "ledger/period", "code", {
      code: "2026",
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      state: "open",
    });
    await ensure(api, "setup/number_series", "key", { key: "payment", prefix: "PAY-", next: 1, padding: 6 });
    const till = await ensure(api, "money/cash_account", "code", {
      code: "E2E1",
      name: "E2E till",
      kind: "cash",
      unit: iqd,
      account: acc.cash,
      account_no: "TILL-7",
    });
    const party = await ensure(api, "party/party", "code", { code: "E2E-C1", name: "E2E Customer", kind: "customer" });
    const done = (await cap(api, "sb_money.payment.save", {
      kind: "receipt",
      party_id: party,
      account_id: till,
      date: "2026-06-01",
      amount_minor: "75000",
      method: "cash",
      reference: "E2E-REF",
    })) as { number: string };
    expect(done.number).toMatch(/^PAY-/);

    await page.goto("/money");
    await expect(page.getByRole("heading", { name: "Money in & out" })).toBeVisible();
    const cards = page.getByTestId("money-accounts");
    await expect(cards).toContainText("E2E till");
    await expect(cards).toContainText("TILL-7");
    const table = page.getByTestId("money-table");
    const row = table.getByRole("row").filter({ hasText: done.number });
    await expect(row).toContainText("E2E Customer");
    await expect(row).toContainText("75,000");
  });

  test("a currency exchange on the screen posts and shows the position", async ({ page }) => {
    const api = page.request;
    const unit = (code: string, name: string, scale: number) =>
      ensure(api, "ledger/unit", "code", { code, name, kind: "currency", scale });
    const iqd = await unit("IQD", "Iraqi dinar", 0);
    const usd = await unit("USD", "US dollar", 2);
    const cash = await ensure(api, "ledger/account", "system_key", {
      code: "E110",
      name: "cash",
      type: "asset",
      system_key: "cash",
      unit: iqd,
    });
    await ensure(api, "ledger/period", "code", {
      code: "2026",
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      state: "open",
    });
    await ensure(api, "setup/number_series", "key", { key: "transfer", prefix: "TR-", next: 1, padding: 6 });
    const till = (code: string, name: string, u: string) =>
      ensure(api, "money/cash_account", "code", { code, name, kind: "cash", unit: u, account: cash, active: true });
    await till("E2E-FXI", "FX dinar box", iqd);
    await till("E2E-FXU", "FX dollar box", usd);

    await page.goto("/money");
    await page.getByTestId("money-transfer").click();
    for (const [id, name] of [
      ["transfer-from", "FX dinar box"],
      ["transfer-to", "FX dollar box"],
    ] as const) {
      const select = page.getByTestId(id);
      const label = (await select.locator("option").allTextContents()).find((o) => o.startsWith(name));
      await select.selectOption({ label: label ?? "" });
    }
    await page.getByTestId("transfer-amount").fill("150000");
    await page.getByTestId("transfer-to-amount").fill("100");
    await page.getByTestId("transfer-form").getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("transfer-form")).toBeHidden();
    await expect(page.getByTestId("money-position")).toContainText("150,000");
    await expect(page.getByTestId("money-received").first()).toBeVisible();
  });
});
