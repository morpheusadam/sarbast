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

/** A currency, made through the domain command: generic writes on ledger models are forbidden. */
async function ensureUnit(api: APIRequestContext, code: string, name: string, scale: number) {
  const base = `/api/v1/t/${slug()}`;
  const found = await api.get(`${base}/ledger/unit`, { params: { filter: JSON.stringify({ code }), limit: "1" } });
  expect(found.ok(), await found.text()).toBe(true);
  const existing = ((await found.json()) as { items?: { id: string }[] }).items?.[0]?.id;
  if (existing) return existing;
  const made = await api.post(`${base}/cap/sb_ledger.unit.save`, {
    headers: HEADERS,
    data: { code, name, scale, active: true },
  });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

/** A till with its own chart line, made the way the app does it (`sb_money.account.save`). */
async function ensureTill(api: APIRequestContext, name: string, unitId: string, accountNo?: string) {
  const base = `/api/v1/t/${slug()}`;
  const found = await api.get(`${base}/money/cash_account`, {
    params: { filter: JSON.stringify({ name }), limit: "1" },
  });
  expect(found.ok(), await found.text()).toBe(true);
  const hit = ((await found.json()) as { items?: { id: string }[] }).items?.[0];
  if (hit) return hit.id;
  const made = await api.post(`${base}/cap/sb_money.account.save`, {
    headers: HEADERS,
    data: { name, kind: "cash", unit_id: unitId, ...(accountNo ? { account_no: accountNo } : {}) },
  });
  expect(made.ok(), await made.text()).toBe(true);
  return ((await made.json()) as { id: string }).id;
}

/** Base unit, company and journal numbering: what the opening document needs. */
async function books(api: APIRequestContext) {
  const iqd = await ensureUnit(api, "IQD", "Iraqi dinar", 0);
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
    await ensureTill(api, "E2E opening till", iqd);

    await page.goto("/opening");
    await expect(page.getByTestId("opening")).toBeVisible();
    await page.getByTestId("opening-ref-0").click();
    await page.getByRole("option", { name: /E2E opening till/ }).click();
    await page.getByTestId("opening-amount-0").fill("5000");
    await page.getByTestId("opening-post").click();
    await page.getByTestId("opening-confirm").click();
    await expect(page.getByTestId("opening-posted")).toBeVisible();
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
