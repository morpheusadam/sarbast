import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Res<T> = { ok: true; value: T } | { ok: false; error: { kind: string; code?: string } };

async function setup() {
  const t = new MockTransport({ latencyMs: 0 });
  const saved = (await t.call("core.money.account_save", {
    name: "USD box",
    kind: "cash",
    account_no: "",
    active: true,
    unit_id: "cur-USD",
  })) as Res<{ id: string }>;
  if (!saved.ok) throw new Error("setup failed");
  const list = (await t.call("core.money.accounts", {})) as Res<{ id: string; balance: { unit: string } }[]>;
  const acc = { ok: list.ok, value: list.ok ? list.value.find((a) => a.id === saved.value.id)! : (null as never) };
  const prov = (await t.call("core.paylink.provider_save", {
    code: "P1",
    label: "P1",
    kind: "pos",
    adapter: "mock",
    cash_account_id: acc.value.id,
  })) as Res<{ id: string }>;
  if (!prov.ok) throw new Error("provider failed");
  return { t, unit: acc.value.balance.unit, provider: prov.value.id };
}

describe("payment requests carry an optional unit (G-A25)", () => {
  it("paylink.start defaults to the account's currency and rejects another one", async () => {
    const { t, unit, provider } = await setup();
    const base = { provider_id: provider, amount_minor: "5000", date: "2026-12-19" as never };
    const ok = (await t.call("core.paylink.start", base)) as Res<{ amount: { unit: string } }>;
    expect(ok.ok && ok.value.amount.unit).toBe(unit);
    const same = (await t.call("core.paylink.start", { ...base, unit })) as Res<{ amount: { unit: string } }>;
    expect(same.ok).toBe(true);
    const other = (await t.call("core.paylink.start", {
      ...base,
      unit: unit === "EUR" ? "GBP" : "EUR",
    })) as Res<unknown>;
    expect(other.ok).toBe(false);
  });
});
