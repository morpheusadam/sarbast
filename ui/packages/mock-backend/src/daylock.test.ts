import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

const lines = [
  { account_id: "a", debit_minor: "100", credit_minor: "0", memo: "" },
  { account_id: "b", debit_minor: "0", credit_minor: "100", memo: "" },
];

describe("day lock", () => {
  it("refuses posting on or before a closed day until the owner reopens it", async () => {
    const mt = new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
    const before = await mt.call("core.close.get", {});
    expect((before as { value: { lock_date: unknown } }).value.lock_date).toBeNull();
    await mt.call("core.close.day", {});
    const after = await mt.call("core.close.get", {});
    expect((after as { value: { lock_date: unknown } }).value.lock_date).toBe("2026-12-02");
    const blocked = await mt.call("core.journal.post", { date: "2026-12-02", memo: "x", lines });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe("period_closed");
    const next = await mt.call("core.journal.post", { date: "2026-12-03", memo: "x", lines });
    expect(next.ok).toBe(true);
    await mt.call("core.close.unlock", {});
    const again = await mt.call("core.journal.post", { date: "2026-12-02", memo: "x", lines });
    expect(again.ok).toBe(true);
  });
});
