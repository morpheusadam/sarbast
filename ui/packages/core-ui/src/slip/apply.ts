import type { SlipUnit } from "./parser";

/** What a confirmed slip hands to the payment form. */
export interface SlipApply {
  /** Digits in the slip's own unit. */
  amount: string;
  unit: SlipUnit;
  /** ISO date (Gregorian), or "" when not given. */
  date: string;
  reference: string;
  bank: string;
}

/**
 * Digits in the books' base unit: toman and rial differ by a factor of ten. Exact decimal text, no
 * floats: rial to toman divides by ten and keeps the remainder ("1255" rial = "125.5" toman).
 */
export function toBaseAmount(digits: string, unit: SlipUnit, base: string): string {
  if (!/^\d+$/.test(digits)) return "";
  const d = digits.replace(/^0+(?=\d)/, "");
  if (base === "IRT" && unit === "rial") {
    const int = d.length > 1 ? d.slice(0, -1) : "0";
    const frac = d.slice(-1);
    return frac === "0" || d === "0" ? int : `${int}.${frac}`;
  }
  if (base === "IRR" && unit === "toman") return d === "0" ? "0" : `${d}0`;
  return d;
}
