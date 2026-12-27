import { beforeAll, describe, expect, it } from "vitest";
import { loggedInTransport } from "../live/fixture.ts";
import { party, till, value } from "../live/seed.ts";
import type { SotunTransport } from "./transport";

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
    cash = await till(t, "Live till", "cash");
    bank = await till(t, "Live bank", "bank");
    customer = await party(t, "Live customer", "customer");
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
    expect(done.number).toMatch(/^R-/);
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
    await value(
      t.call("core.money.save", {
        kind: "receipt",
        party_id: customer,
        account_id: bank,
        date: "2026-06-03",
        amount_minor: "7000",
        method: "transfer",
        reference: "",
        invoice_id: null,
      }),
    );
    const rec = await value<{ book: { id: string }[]; statement: unknown[] }>(
      t.call("core.bankrec.get", { account_id: bank }),
    );
    expect(rec.book.length).toBeGreaterThan(0);
    const setup = await value<{ account_id: string; expected: { minor: string }; denominations: string[] }>(
      t.call("core.cashcount.setup", {}),
    );
    expect(setup.account_id).toBeTruthy();
    expect(setup.denominations.length).toBeGreaterThan(0);
    // The first till is shared with the other live files, so its book balance can be anything.
    const book = BigInt(setup.expected.minor);
    const counted = (book > 1000n ? book - 1000n : 0n).toString();
    const done = await value<{ id: string }>(t.call("core.cashcount.save", { counted_minor: counted, note: "live" }));
    expect(done.id).toBeTruthy();
  });

  it("refuses direct writes of payments", async () => {
    await expect(t.api.crud("money", "payment").create({ kind: "receipt" })).rejects.toMatchObject({
      envelope: { code: "forbidden" },
    });
  });
});
