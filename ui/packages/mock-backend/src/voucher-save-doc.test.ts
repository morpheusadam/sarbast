import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

type Doc = {
  id: string;
  number: string;
  date: string;
  party: string | null;
  lines: number;
  void: boolean;
  note: string | null;
};

describe("RD-6: voucher save returns the saved document", () => {
  it("returns the same row the list shows, so a screen needs no refetch", async () => {
    const mt = t();
    const party = await ok<{ id: string }>(
      mt.call("core.party.create", { name: "Doc buyer", kind: "customer", phone: "", email: "" }),
    );
    const saved = await ok<{ id: string; number: string; voucher?: Doc }>(
      mt.call("gold.voucher.save", {
        party_id: party.id,
        date: "2026-12-01",
        note: "rd6",
        lines: [{ kind: "sell", metal: "gold", karat: 21, weight: "3", rate_minor: "1000" }],
      }),
    );
    expect(saved.voucher?.id).toBe(saved.id);
    expect(saved.voucher?.number).toBe(saved.number);
    expect(saved.voucher).toMatchObject({ date: "2026-12-01", party: "Doc buyer", lines: 1, void: false, note: "rd6" });
    const list = await ok<Doc[]>(mt.call("gold.voucher.list", {}));
    expect(list[0]).toEqual(saved.voucher);
  });
});
