import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

describe("commitment list returns rate_decimal like the server", () => {
  it("keeps a typed decimal rate and returns null for a malformed one", async () => {
    const mt = t();
    const party = await ok<{ id: string }>(
      mt.call("core.party.create", { name: "Supplier", kind: "supplier", phone: "", email: "" }),
    );
    const base = {
      direction: "buy",
      party_id: party.id,
      weight: "10",
      karat: 18,
      rate_minor: "104000050",
      due_date: "2027-04-01",
    };
    await ok(mt.call("gold.commitment.save", { ...base, rate: "1040000.50", date: "2027-03-01" }));
    await ok(mt.call("gold.commitment.save", { ...base, rate: "not-a-number", date: "2027-03-02" }));
    const list = await ok<{ rate_decimal: string | null }[]>(mt.call("gold.commitment.list", { as_of: "2027-03-10" }));
    const rates = list.map((r) => r.rate_decimal);
    expect(rates).toContain("1040000.50");
    expect(rates).toContain(null);
  });
});
