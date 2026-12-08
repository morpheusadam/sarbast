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

const KEYS: [string, string][] = [
  ["cash", "asset"],
  ["bank", "asset"],
  ["ar", "asset"],
  ["ap", "liability"],
  ["cash_over_short", "expense"],
];

async function value<T>(p: Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value as T;
}

async function cashBalance(t: SotunTransport, id: string): Promise<bigint> {
  const accounts = await value<{ id: string; balance: { minor: string } }[]>(t.call("core.money.accounts", {}));
  return BigInt(accounts.find((a) => a.id === id)?.balance.minor ?? "0");
}

describe("money, against a real sarbast-server", () => {
  let t: SotunTransport;
  let cash: string;
  let bank: string;
  let customer: string;

  beforeAll(async () => {
    t = await loggedInTransport();
    const iqd = await ensure(t, "ledger", "unit", "code", {
      code: "IQD",
      name: "Iraqi dinar",
      kind: "currency",
      scale: 0,
    });
    const acc: Record<string, string> = {};
    for (const [i, [key, type]] of KEYS.entries()) {
      acc[key] = await ensure(t, "ledger", "account", "system_key", {
        code: `M${110 + i}`,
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
    await ensure(t, "setup", "number_series", "key", { key: "payment", prefix: "PAY-", next: 1, padding: 6 });
    cash = await ensure(t, "money", "cash_account", "code", {
      code: "LC1",
      name: "Live till",
      kind: "cash",
      unit: iqd,
      account: acc.cash,
    });
    bank = await ensure(t, "money", "cash_account", "code", {
      code: "LB1",
      name: "Live bank",
      kind: "bank",
      unit: iqd,
      account: acc.bank,
    });
    customer = await ensure(t, "party", "party", "code", { code: "LIVE-C1", name: "Live customer", kind: "customer" });
  });

  it("posts a receipt and shows it in the list and the balance", async () => {
    // The live files share one workspace and gold.live posts cash sales to the same till, so the
    // receipt is checked as a change in the balance, not as an absolute balance.
    const before = await cashBalance(t, cash);
    const done = await value<{ id: string; number: string }>(
      t.call("core.money.save", {
        kind: "receipt",
        party_id: customer,
        account_id: cash,
        date: "2026-06-01",
        amount_minor: "120000",
        method: "cash",
        reference: "",
        invoice_id: null,
      }),
    );
    expect(done.number).toMatch(/^PAY-/);
    expect((await cashBalance(t, cash)) - before).toBe(120000n);
    const list = await value<{ id: string; status: string; party_name: string }[]>(t.call("core.money.list", {}));
    expect(list.find((p) => p.id === done.id)).toMatchObject({ status: "posted", party_name: "Live customer" });
  });

  it("tracks a received cheque and voids the receipt when it bounces", async () => {
    await value(
      t.call("core.money.save", {
        kind: "receipt",
        party_id: customer,
        account_id: bank,
        date: "2026-06-02",
        amount_minor: "5000",
        method: "cheque",
        reference: "LIVE-CHQ-1",
        invoice_id: null,
      }),
    );
    const cheques = await value<{ id: string; number: string; status: string }[]>(t.call("core.cheque.list", {}));
    const c = cheques.find((x) => x.number === "LIVE-CHQ-1");
    expect(c?.status).toBe("on_hand");
    const bad = await t.call("core.cheque.status", { id: c?.id, status: "paid" });
    expect(bad).toMatchObject({ ok: false, error: { code: "bad_transition" } });
    expect(await value(t.call("core.cheque.status", { id: c?.id, status: "bounced" }))).toEqual({ ok: true });
    const accounts = await value<{ id: string; balance: { minor: string } }[]>(t.call("core.money.accounts", {}));
    expect(accounts.find((a) => a.id === bank)?.balance.minor).toBe("0");
  });

  it("serves bank reconciliation and the cash count", async () => {
    const rec = await value<{ book: { id: string }[]; statement: unknown[] }>(
      t.call("core.bankrec.get", { account_id: bank }),
    );
    expect(rec.book.length).toBeGreaterThan(0);
    const setup = await value<{ account_id: string; expected: { minor: string }; denominations: string[] }>(
      t.call("core.cashcount.setup", {}),
    );
    expect(setup.account_id).toBeTruthy();
    expect(setup.denominations.length).toBeGreaterThan(0);
    const counted = (BigInt(setup.expected.minor) - 1000n).toString();
    const done = await value<{ id: string }>(t.call("core.cashcount.save", { counted_minor: counted, note: "live" }));
    expect(done.id).toBeTruthy();
  });

  it("refuses direct writes of payments", async () => {
    await expect(t.api.crud("money", "payment").create({ kind: "receipt" })).rejects.toMatchObject({
      envelope: { code: "forbidden" },
    });
  });
});
