import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import type { SotunTransport } from "./transport";

/** Find a record by one field, or create it (other live files may have seeded it already). */
async function ensure(
  t: SotunTransport,
  app: string,
  model: string,
  key: string,
  fields: Record<string, unknown>,
): Promise<string> {
  const crud = t.api.crud(app, model);
  const found = await crud.list({ filter: { [key]: fields[key] }, limit: 1 });
  if (found.items[0]) return found.items[0].id;
  return (await crud.create(fields)).id;
}

/** The system accounts an invoice posts to. */
const KEYS: [string, string][] = [
  ["ar", "asset"],
  ["ap", "liability"],
  ["inventory", "asset"],
  ["sales", "income"],
  ["sales_returns", "income"],
  ["purchases", "expense"],
  ["cogs", "expense"],
  ["rounding", "expense"],
  ["stock_adjustment", "expense"],
];

async function value<T>(p: Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value as T;
}

type Summary = {
  id: string;
  number: string;
  kind: string;
  status: string;
  party_name: string;
  total: { minor: string };
};

describe("trade, against a real sarbast-server", () => {
  let t: SotunTransport;
  let supplier: string;
  let customer: string;
  let item: string;
  let sale: string;
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();

  async function onHand(): Promise<string | undefined> {
    const items = await value<{ id: string; on_hand: string }[]>(t.call("core.item.list", {}));
    return items.find((i) => i.id === item)?.on_hand;
  }

  async function balance(id: string): Promise<string | undefined> {
    const parties = await value<{ id: string; balance: { minor: string } }[]>(
      t.call("core.party.list", { kind: "all" }),
    );
    return parties.find((p) => p.id === id)?.balance.minor;
  }

  function draft(kind: string, party: string, qty: string, price: string, post = true) {
    return {
      kind,
      party_id: party,
      date: "2026-07-01",
      due_date: "2026-07-31",
      lines: [{ item_id: item, qty, unit_price_minor: price, discount_minor: "0" }],
      notes: "live",
      post,
    };
  }

  beforeAll(async () => {
    t = await loggedInTransport();
    const iqd = await ensure(t, "ledger", "unit", "code", {
      code: "IQD",
      name: "Iraqi dinar",
      kind: "currency",
      scale: 0,
    });
    for (const [i, [key, type]] of KEYS.entries()) {
      await ensure(t, "ledger", "account", "system_key", {
        code: `T${110 + i}`,
        name: key,
        type,
        system_key: key,
        unit: iqd,
      });
    }
    await ensure(t, "ledger", "period", "code", {
      code: "2026",
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      state: "open",
    });
    supplier = (
      await value<{ id: string }>(t.call("core.party.create", { name: `Live supplier ${stamp}`, kind: "supplier" }))
    ).id;
    customer = (
      await value<{ id: string }>(t.call("core.party.create", { name: `Live buyer ${stamp}`, kind: "customer" }))
    ).id;
    item = (
      await value<{ id: string }>(
        t.call("core.item.create", {
          name: `Live goods ${stamp}`,
          code: `TR-${stamp}`,
          unit: "piece",
          price_minor: "1500",
        }),
      )
    ).id;
  });

  it("receives stock with a purchase and sells it, moving stock and balances", async () => {
    const bought = await value<{ id: string; number: string }>(
      t.call("core.invoice.save", draft("purchase", supplier, "10", "1000")),
    );
    expect(bought.number).toBeTruthy();
    expect(await onHand()).toBe("10");
    expect(await balance(supplier)).toBe("-10000");

    const sold = await value<{ id: string; number: string }>(
      t.call("core.invoice.save", draft("sale", customer, "4", "1500")),
    );
    sale = sold.id;
    expect(await onHand()).toBe("6");
    expect(await balance(customer)).toBe("6000");

    const inv = await value<Summary & { lines: unknown[]; payments: unknown[] }>(
      t.call("core.invoice.get", { id: sale }),
    );
    expect(inv).toMatchObject({ kind: "sale", status: "posted", total: { minor: "6000" } });
    expect(inv.lines).toHaveLength(1);
    const list = await value<Summary[]>(t.call("core.invoice.list", { kind: "sale" }));
    expect(list.find((s) => s.id === sale)).toMatchObject({ party_name: `Live buyer ${stamp}`, status: "posted" });
    expect(list.every((s) => s.kind === "sale")).toBe(true);
  });

  it("takes a sale return back into stock", async () => {
    await value(t.call("sb_trade.invoice.save", draft("sale_return", customer, "1", "1500")));
    expect(await onHand()).toBe("7");
    expect(await balance(customer)).toBe("4500");
  });

  it("voids a sale once, putting the stock and the balance back", async () => {
    expect(await value<{ id: string }>(t.call("core.invoice.void", { id: sale }))).toBeTruthy();
    expect(await onHand()).toBe("11");
    expect(await balance(customer)).toBe("-1500");
    const again = await t.call("core.invoice.void", { id: sale });
    expect(again).toMatchObject({ ok: false, error: { code: "bad_transition" } });
  });

  it("keeps a draft out of stock and refuses a sale beyond the stock", async () => {
    const d = await value<{ id: string }>(t.call("core.invoice.save", draft("sale", customer, "2", "1500", false)));
    expect(await onHand()).toBe("11");
    expect(await value<Summary>(t.call("core.invoice.get", { id: d.id }))).toMatchObject({ status: "draft" });
    await value(t.call("core.invoice.void", { id: d.id }));
    const short = await t.call("core.invoice.save", draft("sale", customer, "99", "1500"));
    expect(short).toMatchObject({
      ok: false,
      error: { issues: [{ path: "lines.0.qty", code: "insufficient_stock" }] },
    });
    expect(await onHand()).toBe("11");
  });

  it("refuses direct writes of invoices", async () => {
    await expect(t.api.crud("trade", "invoice").create({ kind: "sale" })).rejects.toMatchObject({
      envelope: { code: "forbidden" },
    });
  });
});
