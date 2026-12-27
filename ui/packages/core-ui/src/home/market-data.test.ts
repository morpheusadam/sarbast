import { describe, expect, it } from "vitest";
import { GOLD_RANGES, goldSeries, metalQuotes, mulberry32, RANGE_DAYS, seriesChange } from "./market-data";

describe("market-data", () => {
  it("PRNG is deterministic and in [0,1)", () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    for (let i = 0; i < 50; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it.each(GOLD_RANGES)("goldSeries %s: length, order, positive, deterministic", (range) => {
    for (const unit of ["ounce", "gram18"] as const) {
      const s = goldSeries(range, unit);
      expect(s).toHaveLength(RANGE_DAYS[range]);
      expect(s.every((p) => p.price > 0)).toBe(true);
      expect(s).toEqual(goldSeries(range, unit));
      expect(s[0]!.date < s[s.length - 1]!.date).toBe(true);
    }
  });

  it("ounce ends at the anchor price and gram18 is its 75% share", () => {
    const oz = goldSeries("1m", "ounce");
    const g = goldSeries("1m", "gram18");
    expect(oz[oz.length - 1]!.price).toBe(2684.5);
    expect(g[g.length - 1]!.price).toBeCloseTo((2684.5 * 0.75) / 31.1034768, 1);
  });

  it("short ranges are the tail of longer ones", () => {
    const year = goldSeries("1y", "ounce");
    expect(goldSeries("1w", "ounce")).toEqual(year.slice(-7));
  });

  it("seriesChange is consistent", () => {
    const c = seriesChange(goldSeries("1m", "ounce"));
    expect(c.current).toBe(2684.5);
    expect(Math.sign(c.abs)).toBe(Math.sign(c.pct) || 0);
  });

  it("metalQuotes: six deterministic positive quotes with sparklines", () => {
    const q = metalQuotes();
    expect(q.map((m) => m.id)).toEqual(["gold18", "gold24", "silver", "platinum", "palladium", "copper"]);
    expect(q).toEqual(metalQuotes());
    for (const m of q) {
      expect(m.price).toBeGreaterThan(0);
      expect(m.spark).toHaveLength(30);
      expect(m.spark.every((v) => v > 0)).toBe(true);
      expect(Math.abs(m.changePct)).toBeLessThan(15);
    }
  });
});
