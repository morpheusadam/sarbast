import { decMul } from "@sarbast/client-core";
/** One invoice line in whole minor units: its value before discount. */
export type Gross = bigint;

/** A tax rate in percent ("7.5") as whole basis points (750), in integer maths, never a float. */
export function taxBasisPoints(ratePct: string): bigint {
  return BigInt(decMul(ratePct, "100", 0));
}

const abs = (v: bigint) => (v < 0n ? -v : v);
// round half up, for amounts that are never negative
const div = (a: bigint, b: bigint) => (a * 2n + b) / (b * 2n);

/**
 * Line discounts that bring an invoice to `target`: spread by line value, with VAT counted per
 * line the way the invoice counts it (`taxBp` is the rate in basis points, 0 for none).
 * Per-line rounding can make a total unreachable; the nearest one is returned.
 * Null when the target is below zero or above the invoice without any discount.
 */
export function discountsToTarget(lines: readonly Gross[], target: bigint, taxBp = 0n): bigint[] | null {
  const gross = lines.reduce((a, b) => a + b, 0n);
  const vat = (net: bigint) => div(net * taxBp, 10_000n);
  const totalOf = (discounts: readonly bigint[]) =>
    lines.reduce((sum, g, i) => {
      const net = g - (discounts[i] ?? 0n);
      return sum + net + vat(net);
    }, 0n);
  const none = lines.map(() => 0n);
  if (gross <= 0n || target < 0n || target > totalOf(none)) return null;

  const off = gross - div(target * 10_000n, 10_000n + taxBp);
  const discounts = lines.map((g) => (off * g) / gross);
  let rest = off - discounts.reduce((a, b) => a + b, 0n);
  for (let i = 0; i < lines.length && rest > 0n; i++) {
    const room = (lines[i] ?? 0n) - (discounts[i] ?? 0n);
    const take = room < rest ? room : rest;
    discounts[i] = (discounts[i] ?? 0n) + take;
    rest -= take;
  }

  // VAT rounding per line can miss by a few units: nudge one line at a time while it helps
  for (let step = 0; step < 2 * lines.length + 4; step++) {
    const miss = totalOf(discounts) - target;
    if (miss === 0n) break;
    const by = miss > 0n ? 1n : -1n;
    const at = lines.findIndex((g, i) => {
      const next = (discounts[i] ?? 0n) + by;
      if (next < 0n || next > g) return false;
      const tried = discounts.map((d, j) => (j === i ? next : d));
      return abs(totalOf(tried) - target) < abs(miss);
    });
    if (at < 0) break;
    discounts[at] = (discounts[at] ?? 0n) + by;
  }
  return discounts;
}
