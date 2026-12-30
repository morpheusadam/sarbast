import type { BankReportRow, MoneyAccount, Party, Result, SimpleProfit, StockMovement } from "@sarbast/client-core";
import { expect, it } from "vitest";
import { MockTransport } from "./index";

const shop = () => {
  const mt = new MockTransport({ latencyMs: 0, edition: "inventory", now: () => new Date(2026, 11, 2, 10, 0, 0) });
  return async <T>(id: string, input: unknown) => {
    const r: Result<unknown> = await mt.call(id, input);
    if (!r.ok) throw new Error(`${id} ${JSON.stringify(r.error)}`);
    return r.value as T;
  };
};
const day = "2026-12-02";

it("previews a number without taking it", async () => {
  const call = shop();
  const next = () => call<{ number: string }>("core.shop.next_number", { kind: "receipt" });
  const first = await next();
  expect(await next()).toEqual(first);
  const [account] = await call<MoneyAccount[]>("core.money.accounts", {});
  const made = await call<{ id: string; number: string }>("core.money.save", {
    kind: "receipt",
    account_id: account?.id,
    date: day,
    amount_minor: "5000",
    method: "other",
    reference: "",
    invoice_id: null,
  });
  expect(made.number).toBe(first.number);
  const page = await call<{ rows: { id: string; party_id: string | null; method: string }[] }>("core.money.page", {});
  expect(page.rows.find((r) => r.id === made.id)).toMatchObject({ party_id: null, method: "other" });
});

it("keeps the code, class and category of a bank and books a typed balance as one entry", async () => {
  const call = shop();
  const { id } = await call<{ id: string }>("core.money.account_save", {
    name: "Drawer",
    kind: "cash",
    account_no: "",
    active: true,
    class: "equity",
    category: "shop",
    balance: "700",
  });
  const row = async () => (await call<MoneyAccount[]>("core.money.accounts", {})).find((a) => a.id === id);
  expect(await row()).toMatchObject({ code: "004", class: "equity", category: "shop", balance: { minor: "700" } });
  await call("core.money.account_save", {
    id,
    name: "Drawer",
    kind: "cash",
    account_no: "",
    active: true,
    balance: "400",
  });
  expect(await row()).toMatchObject({ balance: { minor: "400" }, counts: { moves: 2, payments: 0, expenses: 0 } });
  const report = await call<{ rows: BankReportRow[] }>("core.shop.bank_report", { from: day, to: day });
  expect(report.rows.find((r) => r.id === id)).toMatchObject({
    opening: { minor: "0" },
    debit: { minor: "700" },
    credit: { minor: "300" },
    balance: { minor: "400" },
  });
});

it("adds up the short profit page and lists the newest contact first", async () => {
  const call = shop();
  const { rows, currencies } = await call<SimpleProfit>("core.shop.profit_simple", { from: "2026-01-01", to: day });
  const of = (key: string) => BigInt(rows.find((r) => r.key === key)?.amounts[0]?.minor ?? "0");
  expect(rows.every((r) => r.amounts.length === currencies.length)).toBe(true);
  expect(of("net")).toBe(of("sales") - of("cogs") - of("purchases_no_stock") - of("expenses") + of("fx"));
  const old = await call<Party[]>("core.party.list", {});
  expect((await call<Party[]>("core.party.list", { sort: "newest" }))[0]?.id).toBe(old.at(-1)?.id);
});

it("answers a quick count with its movement", async () => {
  const call = shop();
  const { rows } = await call<{ rows: { id: string }[] }>("core.item.query", { sort: "newest", page_size: 1 });
  const made = await call<{ id: string; number: string }>("core.stockcount.quick", {
    item_id: rows[0]?.id,
    change: "2",
  });
  const move = await call<StockMovement>("core.stock.move_get", { id: made.id });
  expect(move).toMatchObject({
    item_id: rows[0]?.id,
    qty: "2",
    kind: "in",
    counted: null,
    doc_no: made.number,
    invoice_number: "",
  });
  const recount = await call<{ id: string }>("core.stockcount.quick", { item_id: rows[0]?.id, counted: "1" });
  expect(await call("core.stock.move_get", { id: recount.id })).toMatchObject({ kind: "adjust", counted: "1" });
  await expect(call("core.item.get", { id: "gone" })).rejects.toThrow("not_found");
});
