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

/** A currency, made through the domain command: generic writes on ledger models are forbidden. */
async function ensureUnit(api: APIRequestContext, code: string, name: string, scale: number) {
  const base = `/api/v1/t/${slug()}`;
  const find = async () => {
    const found = await api.get(`${base}/ledger/unit`, { params: { filter: JSON.stringify({ code }), limit: "1" } });
    expect(found.ok(), await found.text()).toBe(true);
    return ((await found.json()) as { items?: { id: string }[] }).items?.[0]?.id;
  };
  const existing = await find();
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

test.describe("money (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("a receipt posted on the backend shows on the money screen", async ({ page }) => {
    const api = page.request;
    const iqd = await ensureUnit(api, "IQD", "Iraqi dinar", 0);
    await ensure(api, "setup/number_series", "key", { key: "payment", prefix: "PAY-", next: 1, padding: 6 });
    const till = await ensureTill(api, "E2E till", iqd, "TILL-7");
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
    const iqd = await ensureUnit(api, "IQD", "Iraqi dinar", 0);
    const usd = await ensureUnit(api, "USD", "US dollar", 2);
    await ensure(api, "setup/number_series", "key", { key: "transfer", prefix: "TR-", next: 1, padding: 6 });
    await ensureTill(api, "FX dinar box", iqd);
    await ensureTill(api, "FX dollar box", usd);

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
