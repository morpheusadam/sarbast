import { readFileSync } from "node:fs";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { ACCOUNT_FILE, STORAGE_STATE } from "./global-setup";

const slug = () => (JSON.parse(readFileSync(ACCOUNT_FILE, "utf8")) as { slug: string }).slug;
const HEADERS = { "x-sotun": "1", "content-type": "application/json" };

type Row = { id: string; version: number } & Record<string, unknown>;

async function first(api: APIRequestContext, path: string, filter?: Record<string, unknown>): Promise<Row | undefined> {
  const params: Record<string, string> = { limit: "1" };
  if (filter) params.filter = JSON.stringify(filter);
  const found = await api.get(`/api/v1/t/${slug()}/${path}`, { params });
  expect(found.ok(), await found.text()).toBe(true);
  return ((await found.json()) as { items?: Row[] }).items?.[0];
}

/** Find a record by one field, or create it. */
async function ensure(api: APIRequestContext, path: string, key: string, fields: Record<string, unknown>) {
  const found = await first(api, path, { [key]: fields[key] });
  if (found) return found.id;
  const made = await api.post(`/api/v1/t/${slug()}/${path}`, { headers: HEADERS, data: fields });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

/** Base unit, company, open period and journal numbering: what the opening document needs. */
async function books(api: APIRequestContext) {
  const iqd = await ensure(api, "ledger/unit", "code", {
    code: "IQD",
    name: "Iraqi dinar",
    kind: "currency",
    scale: 0,
  });
  await ensure(api, "ledger/period", "code", {
    code: "2026",
    start_date: "2026-01-01",
    end_date: "2026-12-31",
    state: "open",
  });
  const company = await first(api, "setup/company");
  if (!company) {
    const made = await api.post(`/api/v1/t/${slug()}/setup/company`, {
      headers: HEADERS,
      data: { name: "E2E shop", base_unit: iqd },
    });
    expect(made.ok(), await made.text()).toBe(true);
  } else if (!company.base_unit) {
    const r = await api.patch(`/api/v1/t/${slug()}/setup/company/${company.id}`, {
      headers: { ...HEADERS, "if-match": `"${company.version}"` },
      data: { base_unit: iqd },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
  await ensure(api, "setup/number_series", "key", { key: "journal", prefix: "J-", next: 1, padding: 6 });
  return iqd;
}

test.describe("opening document (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("money entered on the screen is posted", async ({ page }) => {
    const api = page.request;
    const iqd = await books(api);
    const accounts: Record<string, string> = {};
    const keys: [string, string][] = [
      ["cash", "asset"],
      ["ar", "asset"],
      ["ap", "liability"],
      ["opening_balance", "equity"],
    ];
    for (const [i, [key, type]] of keys.entries()) {
      accounts[key] = await ensure(api, "ledger/account", "system_key", {
        code: `E${210 + i}`,
        name: key,
        type,
        system_key: key,
        unit: iqd,
      });
    }
    await ensure(api, "money/cash_account", "code", {
      code: "E2E-OPEN",
      name: "E2E opening till",
      kind: "cash",
      unit: iqd,
      account: accounts.cash,
      active: true,
    });

    await page.goto("/opening");
    await expect(page.getByTestId("opening")).toBeVisible();
    await page.getByTestId("opening-ref-0").click();
    await page.getByRole("option", { name: /E2E opening till/ }).click();
    await page.getByTestId("opening-amount-0").fill("5000");
    await page.getByTestId("opening-post").click();
    await page.getByTestId("opening-confirm").click();
    await expect(page).toHaveURL(/\/documents/);
  });

  test("gold entered on the screen is posted", async ({ page }) => {
    const api = page.request;
    await books(api);
    const flag = await first(api, "setup/module_flag", { key: "gold" });
    if (!flag) await ensure(api, "setup/module_flag", "key", { key: "gold", enabled: true });
    else if (!flag.enabled) {
      const r = await api.patch(`/api/v1/t/${slug()}/setup/module_flag/${flag.id}`, {
        headers: { ...HEADERS, "if-match": `"${flag.version}"` },
        data: { enabled: true },
      });
      expect(r.ok(), await r.text()).toBe(true);
    }

    await page.goto("/gold/opening");
    await page.getByTestId("opening-gold-weight").fill("12.5");
    await page.getByTestId("opening-gold-add").click();
    await expect(page.getByTestId("opening-gold-lines")).toBeVisible();
    await page.getByTestId("opening-gold-save").click();
    await expect(page.getByTestId("opening-gold-lines")).toBeHidden();
  });
});
