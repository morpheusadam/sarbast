import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const lines = [
  { account_id: "a", debit_minor: "100", credit_minor: "0", memo: "" },
  { account_id: "b", debit_minor: "0", credit_minor: "100", memo: "" },
];

type Row = { id: string; number: string; status: string; reversed_by?: string | null };

describe("reversal", () => {
  it("a reversal is a new entry and the original shows who reversed it", async () => {
    const mt = new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
    const posted = await mt.call("core.journal.post", { date: "2026-12-02", memo: "x", lines });
    if (!posted.ok) throw new Error("post failed");
    const id = (posted.value as { id: string }).id;
    const rev = await mt.call("core.journal.reverse", { entry_id: id, date: "2026-12-02" });
    if (!rev.ok) throw new Error("reverse failed");
    const list = await mt.call("core.document.list", {});
    if (!list.ok) throw new Error("list failed");
    const rows = list.value as Row[];
    const original = rows.find((r) => r.id === id);
    expect(original?.status).toBe("void");
    expect(original?.reversed_by).toBe((rev.value as { number: string }).number);
    // the reversing entry is its own numbered row; nothing was deleted
    expect(rows.some((r) => r.number === original?.reversed_by)).toBe(true);
  });

  it("voiding twice is refused and burns no number", async () => {
    const mt = new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
    const posted = await mt.call("core.journal.post", { date: "2026-12-02", memo: "x", lines });
    if (!posted.ok) throw new Error("post failed");
    const id = (posted.value as { id: string }).id;
    expect((await mt.call("core.document.void", { id })).ok).toBe(true);
    expect((await mt.call("core.document.void", { id })).ok).toBe(false);
    const a = await mt.call("core.journal.post", { date: "2026-12-02", memo: "y", lines });
    const b = await mt.call("core.journal.post", { date: "2026-12-02", memo: "z", lines });
    if (!a.ok || !b.ok) throw new Error("post failed");
    const n = (v: unknown) => Number(String((v as { number: string }).number).replace(/\D/g, ""));
    expect(n(b.value) - n(a.value)).toBe(1);
  });
});
