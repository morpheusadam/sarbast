import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

describe("position and cost report", () => {
  it("answers one row per purity and totals the fine gold and cost", async () => {
    const t = new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
    const r = await t.call("core.report.run", { id: "gold_position_cost", from: "2026-01-01", to: "2026-12-02" });
    if (!r.ok) throw new Error(r.error.code);
    const v = r.value as {
      rows: { fine: string; cost: string }[];
      totals: { fine: string; cost: string };
      cost_unit: string;
    };
    const fine = v.rows.reduce((s, x) => s + Number(x.fine), 0);
    const cost = v.rows.reduce((s, x) => s + Number(x.cost), 0);
    expect(fine).toBe(Number(v.totals.fine));
    expect(cost).toBe(Number(v.totals.cost));
  });
});
