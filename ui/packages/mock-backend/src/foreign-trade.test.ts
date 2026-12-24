import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

type Reply = { ok: boolean; value?: unknown; error?: { code: string; kind?: string; issues?: { code: string }[] } };

async function party(mt: MockTransport): Promise<string> {
  const r = (await mt.call("core.party.create", {
    name: "Foreign trade party",
    kind: "customer",
    phone: "",
    email: "",
  })) as Reply;
  return (r.value as { id: string }).id;
}

const sell = (extra: Record<string, unknown> = {}) => ({
  kind: "sell",
  weight: "10",
  karat: 21,
  unit: "USD",
  amount_minor: "50000",
  ...extra,
});

describe("foreign-priced buy/sell lines", () => {
  it("freezes a typed rate into the base value", async () => {
    const mt = t();
    const id = await party(mt);
    const r = (await mt.call("gold.voucher.save", {
      party_id: id,
      date: "2026-12-02",
      lines: [sell({ rate: "1500", rate_source: "manual" })],
    })) as Reply;
    expect(r.ok).toBe(true);
    const list = (await mt.call("gold.voucher.list", {})) as Reply;
    expect(JSON.stringify(list.value)).toContain("750000");
  });

  it("needs a rate when the table has none", async () => {
    const mt = t();
    const id = await party(mt);
    const r = (await mt.call("gold.voucher.save", { party_id: id, lines: [sell()] })) as Reply;
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("money.rate_missing");
  });

  it("rejects an unknown rate source", async () => {
    const mt = t();
    const id = await party(mt);
    const r = (await mt.call("gold.voucher.save", {
      party_id: id,
      lines: [sell({ rate: "1500", rate_source: "guess" })],
    })) as Reply;
    expect(r.ok).toBe(false);
  });

  it("refuses a stale table rate unless accept_stale is set", async () => {
    const mt = t();
    const id = await party(mt);
    await mt.call("core.rate.set", { code: "USD", rate: "1400", date: "2026-11-20" });
    const stale = (await mt.call("gold.voucher.save", {
      party_id: id,
      date: "2026-12-02",
      lines: [sell()],
    })) as Reply;
    expect(stale.ok).toBe(false);
    expect(stale.error?.code).toBe("rate_stale");
    expect(stale.error?.kind).toBe("conflict");
    const accepted = (await mt.call("gold.voucher.save", {
      party_id: id,
      date: "2026-12-02",
      lines: [sell({ accept_stale: true })],
    })) as Reply;
    expect(accepted.ok).toBe(true);
  });
});
