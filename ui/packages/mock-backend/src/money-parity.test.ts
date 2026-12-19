import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Account = {
  id: string;
  name: string;
  bank?: string;
  open_date?: string;
  hide_in_vouchers?: boolean;
  balance: { minor: string };
};
type Bank = { id: string; name: string; active: boolean; phone1: string };
type Res<T> = { ok: true; value: T } | { ok: false; error: { kind: string; code?: string } };

const mock = () => new MockTransport({ latencyMs: 0 });

describe("bank accounts keep bank, open date and hide flag (parity-money)", () => {
  it("round-trips the new fields through account_save and accounts", async () => {
    const t = mock();
    const saved = (await t.call("core.money.account_save", {
      name: "Rasheed main",
      kind: "bank",
      account_no: "123-456",
      branch: "Center",
      active: true,
      bank: "Rasheed Bank",
      open_date: "2026-01-15",
      hide_in_vouchers: true,
    })) as Res<{ id: string }>;
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const list = (await t.call("core.money.accounts", { all: true })) as Res<Account[]>;
    if (!list.ok) throw new Error("list failed");
    const row = list.value.find((a) => a.id === saved.value.id);
    expect(row).toMatchObject({ bank: "Rasheed Bank", open_date: "2026-01-15", hide_in_vouchers: true });
    // Editing keeps the other fields and can clear the hide flag.
    await t.call("core.money.account_save", {
      id: saved.value.id,
      name: "Rasheed main",
      kind: "bank",
      account_no: "123-456",
      active: true,
      hide_in_vouchers: false,
    });
    const again = (await t.call("core.money.accounts", { all: true })) as Res<Account[]>;
    if (!again.ok) throw new Error("list failed");
    expect(again.value.find((a) => a.id === saved.value.id)).toMatchObject({
      bank: "Rasheed Bank",
      hide_in_vouchers: false,
    });
  });

  it("opening.post moves the balance of the account it names", async () => {
    const t = mock();
    const saved = (await t.call("core.money.account_save", {
      name: "Opening test",
      kind: "bank",
      account_no: "9",
      active: true,
    })) as Res<{ id: string }>;
    if (!saved.ok) throw new Error("save failed");
    const posted = await t.call("core.opening.post", {
      date: "2026-12-02",
      memo: "Opening",
      kind: "opening",
      lines: [{ account_id: saved.value.id, amount_minor: "250000" }],
    });
    expect(posted.ok).toBe(true);
    const list = (await t.call("core.money.accounts", { all: true })) as Res<Account[]>;
    if (!list.ok) throw new Error("list failed");
    expect(list.value.find((a) => a.id === saved.value.id)?.balance.minor).toBe("250000");
  });
});

describe("banks list (TBANKHA)", () => {
  it("adds a bank, rejects blank and duplicate names, hides without deleting", async () => {
    const t = mock();
    const before = (await t.call("core.bank.list", {})) as Res<Bank[]>;
    if (!before.ok) throw new Error("list failed");
    expect(before.value.length).toBeGreaterThan(0);

    const blank = (await t.call("core.bank.save", { name: "  " })) as Res<{ id: string }>;
    expect(blank.ok).toBe(false);

    const added = (await t.call("core.bank.save", { name: "Test Bank", phone1: "0770" })) as Res<{ id: string }>;
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const dup = (await t.call("core.bank.save", { name: "Test Bank" })) as Res<{ id: string }>;
    expect(dup.ok).toBe(false);

    await t.call("core.bank.save", { id: added.value.id, name: "Test Bank", active: false });
    const active = (await t.call("core.bank.list", {})) as Res<Bank[]>;
    const all = (await t.call("core.bank.list", { all: true })) as Res<Bank[]>;
    if (!active.ok || !all.ok) throw new Error("list failed");
    expect(active.value.some((b) => b.id === added.value.id)).toBe(false);
    expect(all.value.find((b) => b.id === added.value.id)).toMatchObject({ active: false, phone1: "0770" });
  });
});
