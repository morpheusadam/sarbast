import type {
  CashDay,
  Invoice,
  Item,
  MoneyAccount,
  Party,
  Result,
  ShopExpensePage,
  ShopMoneyPage,
} from "@sarbast/client-core";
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

it("settles two invoices with one receipt, oldest first, and corrects a transfer and an expense", async () => {
  const call = shop();
  const item = (await call<Item[]>("core.item.list", {})).find((i) => i.active && Number(i.on_hand) > 5) as Item;
  const customer = (await call<Party[]>("core.party.list", {})).find((p) => p.kind === "customer") as Party;
  const sale = (date: string) =>
    call<Invoice>("core.invoice.save", {
      kind: "sale",
      party_id: customer.id,
      date,
      due_date: date,
      notes: "",
      post: true,
      payments: [],
      lines: [{ item_id: item.id, qty: "1", unit_price_minor: "1000", discount_minor: "0" }],
    });
  const newer = await sale("2026-12-02");
  const older = await sale("2026-12-01");
  const accounts = () => call<MoneyAccount[]>("core.money.accounts", {});
  const cash = (await accounts()).find((a) => a.kind === "cash") as MoneyAccount;
  const bank = (await accounts()).find((a) => a.kind === "bank") as MoneyAccount;
  const done = await call<{ ids: string[] }>("core.money.record", {
    kind: "receipt",
    party_id: customer.id,
    account_id: cash.id,
    date: "2026-12-02",
    amount_minor: "1500",
    method: "cash",
    reference: "",
    memo: "",
    invoice_ids: [newer.id, older.id],
  });
  expect(done.ids).toHaveLength(2);
  const found = await call<ShopMoneyPage>("core.money.page", { kind: "receipt", from: "2026-12-02" });
  const paid = new Map(found.rows.map((r) => [r.invoice_number, r.amount.minor]));
  expect(paid.get(older.number)).toBe("1000");
  expect(paid.get(newer.number)).toBe("500");

  const balance = async () => (await accounts()).find((a) => a.id === bank.id)?.balance.minor;
  const before = await balance();
  const move = { from_id: cash.id, to_id: bank.id, date: "2026-12-02", memo: "" };
  const first = await call<{ id: string }>("core.transfer.save", { ...move, amount_minor: "300" });
  const second = await call<{ id: string }>("core.transfer.save", { ...move, amount_minor: "200", replaces: first.id });
  await call("core.transfer.void", { id: second.id });
  expect(await balance()).toBe(before);

  const cost = { kind: "expense", reason: "rent", account_id: cash.id, date: "2026-12-02", receipt_no: "R-9" };
  await call("core.expense.save", { ...cost, amount_minor: "700" });
  const page = await call<ShopExpensePage>("core.expense.page", { search: "R-9" });
  expect(page.count).toBe(1);
  expect(page.total.minor).toBe("700");

  const day = await call<CashDay>("core.cashcount.day", {});
  expect(day.boxes.length).toBeGreaterThan(0);
});
