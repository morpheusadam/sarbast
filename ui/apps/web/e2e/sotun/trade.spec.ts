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

async function cap<T>(api: APIRequestContext, id: string, input: unknown): Promise<T> {
  const r = await api.post(`/api/v1/t/${slug()}/cap/${id}`, { headers: HEADERS, data: input });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()) as T;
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

test.describe("trade (real backend)", () => {
  test.use({ storageState: STORAGE_STATE });

  test("a sale entered on the screen takes the stock out, and its void puts it back", async ({ page }) => {
    const api = page.request;
    const stamp = Date.now();
    await ensureUnit(api, "IQD", "Iraqi dinar", 0);
    const supplier = await ensure(api, "party/party", "code", {
      code: "E2E-S1",
      name: "E2E Supplier",
      kind: "supplier",
    });
    const buyer = await ensure(api, "party/party", "code", {
      code: "E2E-C2",
      name: "E2E Trade buyer",
      kind: "customer",
    });
    const item = (
      await cap<{ id: string }>(api, "sb_stock.item.create", {
        name: `E2E Goods ${stamp}`,
        code: `E2E-G${stamp}`,
        unit: "piece",
        price_minor: "1500",
      })
    ).id;
    const onHand = async () =>
      (await cap<{ id: string; on_hand: string }[]>(api, "sb_stock.item.list", {})).find((i) => i.id === item)?.on_hand;
    const balance = async () =>
      (await cap<{ id: string; balance: { minor: string } }[]>(api, "sb_party.party.list", { kind: "all" })).find(
        (p) => p.id === buyer,
      )?.balance.minor;

    // stock arrives with a purchase posted on the backend
    await cap(api, "sb_trade.invoice.save", {
      kind: "purchase",
      party_id: supplier,
      date: "2026-07-01",
      due_date: "2026-07-01",
      lines: [{ item_id: item, qty: "10", unit_price_minor: "1000", discount_minor: "0" }],
      notes: "",
      post: true,
    });
    expect(await onHand()).toBe("10");
    const before = BigInt((await balance()) ?? "0");

    // the sale is entered and posted on the screen
    await page.goto("/sales/new");
    await page.getByTestId("invoice-party").fill("E2E Trade buyer");
    await page.getByTestId("invoice-party").press("Enter");
    await page.getByTestId("line-item-0").fill(`E2E-G${stamp}`);
    await page.getByTestId("line-item-0").press("Enter");
    await page.getByTestId("line-qty-0").fill("3");
    await expect(page.getByTestId("invoice-total")).not.toBeEmpty();
    await page.getByTestId("invoice-post").click();
    await page.getByTestId("invoice-post-confirm").click();
    await expect(page).toHaveURL(/\/sales\/[^/]+$/);
    await expect(page.getByTestId("invoice-void")).toBeVisible();
    expect(await onHand()).toBe("7");
    expect(BigInt((await balance()) ?? "0") - before).toBe(4500n);

    await page.goto("/sales");
    await expect(
      page.getByTestId("invoice-table").getByRole("row").filter({ hasText: "E2E Trade buyer" }).first(),
    ).toBeVisible();
    await page.goBack();

    // one of the three comes back, then the return itself is voided
    const sale = page.url();
    await page.getByTestId("invoice-return").click();
    await page.getByTestId("return-qty-0").fill("1");
    await page.getByTestId("return-confirm").click();
    await expect(page.getByTestId("invoice-return-of")).toBeVisible();
    expect(await onHand()).toBe("8");
    expect(BigInt((await balance()) ?? "0") - before).toBe(3000n);
    await page.getByTestId("invoice-void").click();
    await page.getByTestId("invoice-void-confirm").click();
    await expect(page.getByTestId("invoice-void")).toHaveCount(0);
    expect(await onHand()).toBe("7");

    // back to proforma and final again: stock and balance follow
    await page.goto(sale);
    await page.getByTestId("invoice-to-proforma").click();
    await page.getByTestId("invoice-to-proforma-confirm").click();
    await expect(page.getByTestId("invoice-make-final")).toBeVisible();
    expect(await onHand()).toBe("10");
    await page.getByTestId("invoice-make-final").click();
    await expect(page.getByTestId("invoice-to-proforma")).toBeVisible();
    expect(await onHand()).toBe("7");
    expect(BigInt((await balance()) ?? "0") - before).toBe(4500n);

    // voiding it puts the stock and the balance back
    await page.getByTestId("invoice-void").click();
    await page.getByTestId("invoice-void-confirm").click();
    await expect(page.getByTestId("invoice-void")).toHaveCount(0);
    expect(await onHand()).toBe("10");
    expect(BigInt((await balance()) ?? "0")).toBe(before);
  });
});
