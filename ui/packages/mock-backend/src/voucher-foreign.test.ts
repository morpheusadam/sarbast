import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

type Row = {
  id: string;
  money: { minor: string };
  weight_in?: string;
  weight_out?: string;
  by_unit?: { unit: string; minor: string }[];
};

describe("mock voucher list shows what was traded (F40) and keeps the document currency (F22)", () => {
  it("a foreign-priced sell counts its base value in the balance and lists weight plus USD", async () => {
    const mt = t();
    const party = await ok<{ id: string }>(
      mt.call("core.party.create", { name: "Foreign buyer", kind: "customer", phone: "", email: "" }),
    );
    const made = await ok<{ id: string }>(
      mt.call("gold.voucher.save", {
        party_id: party.id,
        date: "2026-12-01",
        lines: [
          {
            kind: "sell",
            metal: "gold",
            karat: "21",
            weight: "10",
            unit: "USD",
            amount_minor: "50000",
            rate: "1500",
            base_minor: "750000",
          },
        ],
      }),
    );
    const rows = await ok<Row[]>(mt.call("gold.voucher.list", {}));
    const row = rows.find((r) => r.id === made.id);
    expect(row?.weight_out).toBe("10.000");
    expect(row?.weight_in).toBe("0.000");
    expect(row?.by_unit).toEqual([{ unit: "USD", minor: "50000" }]);
    expect(row?.money.minor).toBe("750000");
  });
});
