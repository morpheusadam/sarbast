import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import type { SotunTransport } from "./transport";

interface Money {
  unit: string;
  minor: string;
}

describe("ledger package, against a real sarbast-server", () => {
  let t: SotunTransport;
  let cash = "";
  let sales = "";
  const today = new Date().toISOString().slice(0, 10);
  const year = today.slice(0, 4);

  const ok = async <T>(id: string, input: unknown): Promise<T> => {
    const r = await t.call(id, input as never);
    if (!r.ok) throw new Error(`${id} failed: ${r.error.code}`);
    return r.value as T;
  };

  /** Find a record by one unique field, or create it. */
  const ensure = async (app: string, model: string, key: Record<string, unknown>, fields: Record<string, unknown>) => {
    const crud = t.api.crud(app, model);
    const found = await crud.list({ filter: key, limit: 1 });
    return found.items[0] ?? (await crud.create({ ...key, ...fields }));
  };

  /** A chart account by code, made with the domain command (generic ledger writes are forbidden). */
  const account = async (code: string, name: string, type: string): Promise<string> => {
    const found = await t.api.crud("ledger", "account").list({ filter: { code }, limit: 1 });
    if (found.items[0]) return found.items[0].id;
    return ((await t.api.cap("sb_ledger.account.save", { code, name, type })) as { id: string }).id;
  };

  beforeAll(async () => {
    t = await loggedInTransport();
    const units = await t.api.crud("ledger", "unit").list({ filter: { kind: "currency" }, limit: 1 });
    if (units.items.length === 0) {
      await t.api.cap("sb_ledger.unit.save", { code: "IQD", name: "Iraqi dinar", scale: 0, active: true });
    }
    await ensure("setup", "number_series", { key: "journal" }, { prefix: "J-", next: 1, padding: 6 });
    cash = await account("LT-CASH", "Live cash", "asset");
    sales = await account("LT-SALES", "Live sales", "income");
  });

  it("posts a manual journal and shows it in the chart, ledger, documents and reports", async () => {
    const done = await ok<{ id: string; number: string }>("core.journal.post", {
      date: today,
      memo: "live sale",
      lines: [
        { account_id: cash, debit_minor: "1500", credit_minor: "0" },
        { account_id: sales, debit_minor: "0", credit_minor: "1500" },
      ],
    });
    expect(done.id).toBeTruthy();
    expect(done.number).toMatch(/^J-\d+$/);

    const chart = await ok<{ id: string; balance: Money; is_group: boolean }[]>("core.account.list", {});
    expect(chart.find((a) => a.id === cash)?.balance.minor).toBe("1500");

    const ledger = await ok<{ doc_no: string; debit: Money; balance: Money }[]>("core.ledger.get", {
      account_id: cash,
    });
    const line = ledger.find((l) => l.doc_no === done.number);
    expect(line?.debit.minor).toBe("1500");
    expect(line?.balance.minor).toBe("1500");

    const docs = await ok<{ id: string; type: string; status: string }[]>("core.document.list", {});
    expect(docs.find((d) => d.id === done.id)).toMatchObject({ type: "journal", status: "posted" });

    const tb = await ok<{ rows: { name: string; debit: Money }[]; totals: { debit: Money; credit: Money } }>(
      "core.report.run",
      { id: "trial_balance", from: `${year}-01-01`, to: today },
    );
    expect(tb.rows.find((r) => r.name === "Live cash")?.debit.minor).toBe("1500");
    expect(tb.totals.debit.minor).toBe(tb.totals.credit.minor);

    const pl = await ok<{ rows: unknown[] }>("core.report.run", {
      id: "profit_loss",
      from: `${year}-01-01`,
      to: today,
    });
    expect(pl.rows.length).toBeGreaterThan(0);
  });

  it("refuses an unbalanced journal", async () => {
    const r = await t.call("core.journal.post", {
      date: today,
      lines: [
        { account_id: cash, debit_minor: "10", credit_minor: "0" },
        { account_id: sales, debit_minor: "0", credit_minor: "9" },
      ],
    } as never);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe("entry_unbalanced");
  });

  it("closes the day and closes then locks a month", async () => {
    const state = await ok<{ business_date: string; checks: { code: string }[]; periods: unknown[] }>(
      "core.close.get",
      {},
    );
    expect(state.checks.map((c) => c.code)).toContain("drafts");
    expect(state.periods.length).toBeGreaterThan(0);

    const day = await ok<{ ok: boolean; next_date: string }>("core.close.day", {});
    expect(day.ok).toBe(true);
    expect(day.next_date > state.business_date).toBe(true);

    // a month long before any other live test posts
    expect(await ok("core.close.period", { month: "2001-01-01", status: "closed" })).toMatchObject({ ok: true });
    const refused = await t.call("core.journal.post", {
      date: "2001-01-15",
      lines: [
        { account_id: cash, debit_minor: "5", credit_minor: "0" },
        { account_id: sales, debit_minor: "0", credit_minor: "5" },
      ],
    } as never);
    expect(!refused.ok && refused.error.code).toBe("period_closed");
    expect(await ok("core.close.period", { month: "2001-01-01", status: "locked" })).toMatchObject({ ok: true });
    const relock = await t.call("core.close.period", { month: "2001-01-01", status: "closed" } as never);
    expect(!relock.ok && relock.error.code).toBe("bad_transition");
  });

  it("lists the audit trail in the contract's shape", async () => {
    const events = await ok<{ id: string; at: string; action: string; entity: string }[]>("core.audit.list", {});
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) {
      expect(typeof e.id).toBe("string");
      expect(["create", "post", "void", "update", "login", "settings", "approve", "close"]).toContain(e.action);
    }
  });
});
