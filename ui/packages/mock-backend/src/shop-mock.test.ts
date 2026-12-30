import type { Invoice, InvoiceDraft, InvoicePage, Item, MoneyAccount, Result } from "@sarbast/client-core";
import { expect, it } from "vitest";
import { MockTransport } from "./index";

const ok = <T>(r: Result<unknown>) => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value as T;
};

it("sells without a name, edits under the same number and cancels with the money", async () => {
  const mt = new MockTransport({ latencyMs: 0, edition: "inventory", now: () => new Date(2026, 11, 2, 10, 0, 0) });
  const call = async <T>(id: string, input: unknown) => ok<T>(await mt.call(id, input));
  const item = (await call<Item[]>("core.item.list", {})).find((i) => i.active && Number(i.on_hand) > 5) as Item;
  const cash = async () => (await call<MoneyAccount[]>("core.money.accounts", {})).find((a) => a.kind === "cash");
  const stock = async () => (await call<Item[]>("core.item.list", {})).find((i) => i.id === item.id)?.on_hand;
  const [had, held] = [(await cash())?.balance.minor, await stock()];
  const account_id = (await cash())?.id;
  const draft = (qty: string, paid: string): InvoiceDraft =>
    ({
      kind: "sale",
      party_id: "",
      walk_in: true,
      date: "2026-12-02",
      due_date: "2026-12-02",
      notes: "",
      post: true,
      payments: [{ account_id, amount_minor: paid, method: "cash" }],
      lines: [{ item_id: item.id, qty, unit_price_minor: "1000", discount_minor: "0" }],
    }) as unknown as InvoiceDraft;

  const refused = await mt.call("core.invoice.save", draft("2", "1500"));
  expect(refused.ok).toBe(false);
  expect(await stock()).toBe(held);

  const first = await call<Invoice>("core.invoice.save", draft("2", "2000"));
  expect(Number(await stock())).toBe(Number(held) - 2);
  const second = await call<Invoice>("core.invoice.save", { ...draft("3", "1000"), replaces: first.id });
  expect(second.number).toBe(first.number);
  expect(Number(await stock())).toBe(Number(held) - 3);
  const page = await call<InvoicePage>("core.invoice.page", { kind: "sale", search: first.number });
  expect(page.rows.map((r) => [r.id, r.pay_status])).toEqual([[second.id, "paid"]]);

  await call("core.invoice.void", { id: second.id, reason: "test", with_payments: true });
  expect(await stock()).toBe(held);
  expect((await cash())?.balance.minor).toBe(had);
});

it("returns goods by quantity alone, at the price and in the currency of the sale", async () => {
  const mt = new MockTransport({ latencyMs: 0, edition: "inventory", now: () => new Date(2026, 11, 2, 10, 0, 0) });
  const call = async <T>(id: string, input: unknown) => ok<T>(await mt.call(id, input));
  const item = (await call<Item[]>("core.item.list", {})).find((i) => i.active && Number(i.on_hand) > 5) as Item;
  const [party] = await call<{ id: string }[]>("core.party.list", {});
  const base = { party_id: party?.id, date: "2026-12-02", due_date: "2026-12-02", notes: "", post: true };
  const save = async (draft: object) => {
    const { id } = await call<Invoice>("core.invoice.save", draft);
    return call<Invoice>("core.invoice.get", { id });
  };
  const sold = await save({
    ...base,
    kind: "sale",
    lines: [{ item_id: item.id, qty: "3", unit_price_minor: "1000", discount_minor: "0" }],
  });
  const back = await save({
    ...base,
    kind: "sale_return",
    return_of: sold.id,
    lines: [{ item_id: item.id, qty: "2" }],
  });
  expect(back.total.minor).toBe("2000");
  expect(back.total.unit).toBe(sold.total.unit);
});

it("returns the line it is told to when one item was sold at two prices", async () => {
  const mt = new MockTransport({ latencyMs: 0, edition: "inventory", now: () => new Date(2026, 11, 2, 10, 0, 0) });
  const call = async <T>(id: string, input: unknown) => ok<T>(await mt.call(id, input));
  const item = (await call<Item[]>("core.item.list", {})).find((i) => i.active && Number(i.on_hand) > 5) as Item;
  const [party] = await call<{ id: string }[]>("core.party.list", {});
  const base = { party_id: party?.id, date: "2026-12-02", due_date: "2026-12-02", notes: "", post: true };
  const save = async (draft: object) => {
    const { id } = await call<Invoice>("core.invoice.save", draft);
    return call<Invoice>("core.invoice.get", { id });
  };
  const line = (price: string) => ({ item_id: item.id, qty: "1", unit_price_minor: price, discount_minor: "0" });
  const sold = await save({ ...base, kind: "sale", lines: [line("1000"), line("100")] });
  const back = { ...base, kind: "sale_return", return_of: sold.id };
  const second = await save({ ...back, lines: [{ item_id: item.id, qty: "1", return_seq: 2 }] });
  expect(second.total.minor).toBe("100");
  const left = await call<Invoice>("core.invoice.get", { id: sold.id });
  expect(left.lines.map((l) => l.returnable_qty)).toEqual(["1", "0"]);
  const again = await mt.call("core.invoice.save", { ...back, lines: [{ item_id: item.id, qty: "1", return_seq: 2 }] });
  expect(again.ok).toBe(false);
});
