import { describe, expect, it } from "vitest";
import { averageAdjustment, daysBetween, percentToBp } from "./cheque-average";

describe("cheque averaging maths", () => {
  it("turns a percent into basis points without floats", () => {
    expect(percentToBp("")).toBe(0n);
    expect(percentToBp("0")).toBe(0n);
    expect(percentToBp("2.5")).toBe(250n);
    expect(percentToBp("-1")).toBeNull();
    expect(percentToBp("abc")).toBeNull();
  });
  it("counts whole days between ISO dates", () => {
    expect(daysBetween("2026-12-01", "2026-12-31")).toBe(30);
    expect(daysBetween("2026-12-31", "2026-12-01")).toBe(-30);
    expect(daysBetween("2026-12-01", "2026-12-01")).toBe(0);
  });
  it("adjusts by the monthly percent per day, rounded half away from zero", () => {
    // 1% a month on 1,000,000 for 30 days = 10,000
    expect(averageAdjustment(1_000_000n, 100n, 30)).toBe(10_000n);
    // half a month = 5,000
    expect(averageAdjustment(1_000_000n, 100n, 15)).toBe(5_000n);
    // zero percent or zero days changes nothing
    expect(averageAdjustment(1_000_000n, 0n, 30)).toBe(0n);
    expect(averageAdjustment(1_000_000n, 100n, 0)).toBe(0n);
    // earlier dates give a negative adjustment, symmetric rounding
    expect(averageAdjustment(1_000_000n, 100n, -30)).toBe(-10_000n);
    expect(averageAdjustment(1n, 100n, 15)).toBe(0n);
    expect(averageAdjustment(100n, 100n, 15)).toBe(1n);
    expect(averageAdjustment(100n, 100n, -15)).toBe(-1n);
  });
});
