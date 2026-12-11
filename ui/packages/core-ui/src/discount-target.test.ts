import { describe, expect, it } from "vitest";
import { discountsToTarget } from "./discount-target";

const total = (gross: bigint[], off: bigint[], bp = 0n) =>
  gross.reduce((sum, g, i) => {
    const net = g - (off[i] ?? 0n);
    return sum + net + (net * bp * 2n + 10_000n) / 20_000n;
  }, 0n);

describe("discountsToTarget", () => {
  it("spreads the discount by line value and lands on the target", () => {
    const off = discountsToTarget([300_000n, 100_000n], 380_000n);
    expect(off).toEqual([15_000n, 5_000n]);
  });

  it("lands on the target with VAT counted per line", () => {
    const gross = [333_333n, 111_111n, 7n];
    const off = discountsToTarget(gross, 450_000n, 900n);
    expect(off).not.toBeNull();
    expect(total(gross, off ?? [], 900n)).toBe(450_000n);
  });

  it("refuses a total above the invoice or below zero", () => {
    expect(discountsToTarget([1000n], 1001n)).toBeNull();
    expect(discountsToTarget([1000n], -1n)).toBeNull();
    expect(discountsToTarget([], 0n)).toBeNull();
  });
});
