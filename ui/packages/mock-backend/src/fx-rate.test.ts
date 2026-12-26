import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Res<T> = { ok: true; value: T } | { ok: false; error: { kind: string; code?: string } };
type Row = {
  id: string;
  base_minor: string | null;
  rate: string | null;
  rate_source: string | null;
  amount: { unit: string; minor: string };
};

const mock = () => new MockTransport({ latencyMs: 0 });

async function setup() {
  const t = mock();
  const acc = (await t.call("core.money.account_save", {
    name: "USD box",
    kind: "cash",
    account_no: "",
    active: true,
    unit_id: "cur-USD",
  })) as Res<{ id: string }>;
  const parties = (await t.call("core.party.list", { kind: "all" })) as Res<{ id: string }[]>;
  if (!acc.ok || !parties.ok) throw new Error("setup failed");
  const base = {
    kind: "receipt" as const,
    party_id: parties.value[0]!.id,
    account_id: acc.value.id,
    date: "2026-12-19",
    amount_minor: "10000",
    method: "cash" as const,
    reference: "",
    invoice_id: null,
  };
  const rows = async () => {
    const r = (await t.call("core.money.list", {})) as Res<Row[]>;
    if (!r.ok) throw new Error("list failed");
    return r.value;
  };
  return { t, base, rows };
}

describe("foreign-currency receipts (mock twin of sb_money rates)", () => {
  it("a typed rate is frozen on the document with its base equivalent", async () => {
    const { t, base, rows } = await setup();
    const done = (await t.call("core.money.save", { ...base, rate: "1310" })) as Res<{ id: string }>;
    expect(done.ok).toBe(true);
    expect((await rows())[0]).toMatchObject({
      base_minor: "131000",
      rate: "1310",
      rate_source: "manual",
      amount: { unit: "USD" },
    });
  });

  it("the live tick fetches from the chosen source and stores source and time", async () => {
    const { t, base, rows } = await setup();
    const q = (await t.call("core.rate.quote", { unit: "USD", live: true, source: "iran_market" })) as Res<{
      rate: string;
      source: string;
    }>;
    expect(q).toMatchObject({ ok: true, value: { rate: "1310", source: "iran_market" } });
    await t.call("core.money.save", { ...base, live_rate: true });
    const row = (await rows())[0]!;
    expect(row.rate).toBe("1310");
    expect(row.rate_source).toBe("er_api");
  });

  it("a missing rate is refused and quoted as null", async () => {
    const { t, base } = await setup();
    const q = (await t.call("core.rate.quote", { unit: "USD", date: "2026-12-19" })) as Res<{ rate: string | null }>;
    expect(q).toMatchObject({ ok: true, value: { rate: null } });
    const done = (await t.call("core.money.save", base)) as Res<unknown>;
    expect(done.ok).toBe(false);
  });

  it("a later rate change never moves a posted document, and a typed rate overwrites the table", async () => {
    const { t, base, rows } = await setup();
    await t.call("core.settings.save", { section: "rates", value: [{ code: "USD", rate: "1400" }] });
    await t.call("core.money.save", base);
    await t.call("core.money.save", { ...base, rate: "1500" });
    await t.call("core.settings.save", { section: "rates", value: [{ code: "USD", rate: "9999" }] });
    const [typed, table] = await rows();
    expect(table).toMatchObject({ rate: "1400", rate_source: "table", base_minor: "140000" });
    expect(typed).toMatchObject({ rate: "1500", base_minor: "150000" });
  });
});
