import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });

async function ok<T>(p: Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

type Book = {
  unfixed: { party_id: string; grams_21: string }[];
  fixings: { id: string; number?: string; state?: string }[];
};

describe("mock gold.fixing.void follows the server", () => {
  it("restores the open metal, marks the fixing void and is a no-op the second time", async () => {
    const mt = t();
    const before = await ok<Book>(mt.call("gold.fixing.book", {}));
    const pos = before.unfixed.find((u) => Number(u.grams_21) !== 0);
    if (!pos) throw new Error("mock has no open position");
    const made = await ok<{ id: string; number: string }>(
      mt.call("gold.fixing.create", { party_id: pos.party_id, close_all: true, rate_minor: "1000000" }),
    );
    expect(made.number).toMatch(/^FX-/);
    const mid = await ok<Book>(mt.call("gold.fixing.book", {}));
    expect(mid.unfixed.find((u) => u.party_id === pos.party_id)?.grams_21).not.toBe(pos.grams_21);

    await ok(mt.call("gold.fixing.void", { id: made.id, reason: "typo" }));
    await ok(mt.call("gold.fixing.void", { id: made.id }));
    const after = await ok<Book>(mt.call("gold.fixing.book", {}));
    expect(after.unfixed.find((u) => u.party_id === pos.party_id)?.grams_21).toBe(pos.grams_21);
    expect(after.fixings.find((f) => f.id === made.id)?.state).toBe("void");
  });
});
