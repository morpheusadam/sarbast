import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

describe("cheque status report (G-B17)", () => {
  it("lists cheques by status with party, bank and a total that matches the rows", async () => {
    const t = new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
    const r = await t.call("core.report.run", { id: "cheque_status", from: "2000-01-01", to: "2100-01-01" });
    if (!r.ok) throw new Error(r.error.code);
    const v = r.value as { columns: { key: string }[]; rows: { status: string }[] };
    expect(v.columns.map((c) => c.key)).toEqual(
      expect.arrayContaining(["number", "party", "bank", "due_date", "status"]),
    );
    const all = await t.call("core.cheque.list", {});
    if (!all.ok) throw new Error(all.error.code);
    expect(v.rows.length).toBe((all.value as unknown[]).length);
  });
});
