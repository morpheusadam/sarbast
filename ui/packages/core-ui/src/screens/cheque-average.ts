import { decMul, parseUserDecimal } from "@sarbast/client-core";

/** Days in the month used to turn a monthly percent into a per-day rate. */
const MONTH_DAYS = 30n;

/** "2.5" -> 250n basis points (hundredths of a percent). Null when the text is not a number or is negative. */
export function percentToBp(text: string): bigint | null {
  if (!text.trim()) return 0n;
  const parsed = parseUserDecimal(text);
  if (parsed === null || parsed.startsWith("-")) return null;
  return BigInt(decMul(parsed, "100", 0));
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

/**
 * Discount (or surcharge) for a total settled `days` days away from the averaged date, at a monthly
 * percent given in basis points. Integer minor units, rounded half away from zero, never a float.
 */
export function averageAdjustment(total: bigint, bp: bigint, days: number): bigint {
  const num = total * bp * BigInt(days);
  const den = 10_000n * MONTH_DAYS;
  const half = den / 2n;
  return num >= 0n ? (num + half) / den : -((-num + half) / den);
}
