/**
 * What the screens send and ask for, made against a real sarbast-server: the calls where the demo
 * backend and the server once answered differently (fields, first page).
 */
import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import { account, till, value } from "../live/seed.ts";
import type { SotunTransport } from "./transport";

type Row = { id: string };

describe("screen calls, live", () => {
  let t: SotunTransport;
  let cash: string;
  let customer: string;
  let item: string;
  let chart: string;
  const stamp = Date.now().toString(36).slice(-6).toUpperCase();

  const ok = <T>(id: string, input: unknown): Promise<T> => value<T>(t.call(id, input as never));

  async function person(name: string, kind: "customer" | "supplier"): Promise<string> {
    return (await ok<Row>("core.party.create", { name: `${name} ${stamp}`, kind })).id;
  }

  async function invoice(kind: "sale" | "purchase", party_id: string): Promise<void> {
    await ok("core.invoice.save", {
      kind,
      party_id,
      date: "2026-01-10",
      due_date: "2026-01-20",
      lines: [{ item_id: item, qty: "2", unit_price_minor: "1000", discount_minor: "0" }],
      notes: "",
      post: true,
    });
  }

  beforeAll(async () => {
    t = await loggedInTransport();
    cash = await till(t, "Live till", "cash");
    chart = await account(t, `PG-${stamp}`, `Paged cash ${stamp}`, "asset");
    const income = await account(t, `PGI-${stamp}`, `Paged income ${stamp}`, "income");
    customer = await person("Paged buyer", "customer");
    const other = await person("Paged second buyer", "customer");
    const supplier = await person("Paged supplier", "supplier");
    for (const n of [1, 2]) {
      const made = await ok<Row>("core.item.create", { name: `Paged goods ${n} ${stamp}`, code: `PG${n}-${stamp}` });
      item = made.id;
    }
    // more bought than the three sales take, so the store still holds some
    for (let n = 0; n < 4; n++) await invoice("purchase", supplier);
    for (const party_id of [customer, customer, other]) await invoice("sale", party_id);
    for (const n of [1, 2]) {
      await ok("core.money.record", {
        kind: "receipt",
        party_id: customer,
        account_id: cash,
        date: "2026-01-11",
        amount_minor: "100",
        method: "cash",
        reference: "",
        invoice_id: null,
      });
      await ok("core.expense.save", {
        kind: "expense",
        reason: `Paged tea ${n} ${stamp}`,
        account_id: cash,
        amount_minor: "50",
      });
      await ok("core.journal.post", {
        date: "2026-01-12",
        memo: "paged",
        lines: [
          { account_id: chart, debit_minor: "10", credit_minor: "0" },
          { account_id: income, debit_minor: "0", credit_minor: "10" },
        ],
      });
    }
  });

  it("keeps the told settled amount of a receipt taken in another currency", async () => {
    const buyer = await person("Dollar buyer", "customer");
    await ok("core.money.record", {
      kind: "receipt",
      party_id: buyer,
      account_id: cash,
      date: "2026-01-11",
      amount_minor: "65500",
      method: "cash",
      reference: "",
      invoice_id: null,
      settle_unit: "USD",
      settle_rate: "1310",
      // the rate alone would say 5000
      settle_minor: "5100",
    });
    const statement = await ok<{ balances: { unit: string; minor: string }[] }>("core.party.statement", { id: buyer });
    expect(statement.balances).toContainEqual(expect.objectContaining({ unit: "USD", minor: "-5100" }));
  });

  it("saves an item with every field the item form sends", async () => {
    const saved = await ok<object>("core.item.update", {
      id: item,
      active: true,
      name: `Edited goods ${stamp}`,
      code: `PG2-${stamp}`,
      category: "Tea",
      unit: "piece",
      unit_label: null,
      price_minor: "3000",
      cost_minor: "2000",
      buy_price_minor: "2000",
      reorder_level: "2",
      barcode: `99${stamp}`,
      service: false,
      tracked: true,
      description: "edited",
      tax_rate: "0",
      wholesale_price_minor: "2800",
      colleague_price_minor: "2700",
      pack_label: "box",
      pack_size: "6",
      pack_price_minor: "17000",
      pack_barcode: `98${stamp}`,
      price_unit: "",
    });
    expect(saved).toMatchObject({ name: `Edited goods ${stamp}`, price: { minor: "3000" } });
  });

  it.each([
    ["core.invoice.page", () => ({ kind: "sale" })],
    ["core.money.page", () => ({})],
    ["core.expense.page", () => ({})],
    ["core.party.page", () => ({})],
    ["core.party.documents", () => ({ id: customer })],
    ["core.party.followups", () => ({})],
    ["core.ledger.page", () => ({ account_id: chart })],
  ])("%s starts at offset 0", async (id, input) => {
    const page = async (offset: number) => (await ok<{ rows: unknown[] }>(id, { ...input(), limit: 1, offset })).rows;
    const first = await page(0);
    const second = await page(1);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second).not.toEqual(first);
  });

  it.each(["core.item.query", "core.stock.journal"])("%s counts pages from 1", async (id) => {
    const page = async (n: number) => (await ok<{ rows: unknown[] }>(id, { page: n, page_size: 1 })).rows;
    const first = await page(1);
    const second = await page(2);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(second).not.toEqual(first);
  });

  it("core.warehouse.goods counts pages from 1", async () => {
    const [store] = await ok<Row[]>("core.warehouse.list", {});
    const first = await ok<{ rows: unknown[] }>("core.warehouse.goods", { id: store?.id, page: 1 });
    expect(first.rows.length).toBeGreaterThan(0);
  });
});
