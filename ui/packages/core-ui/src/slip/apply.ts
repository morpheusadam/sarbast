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

/** Digits in the books' base unit: toman and rial differ by a factor of ten. */
export function toBaseAmount(digits: string, unit: SlipUnit, base: string): string {
  if (!/^\d+$/.test(digits)) return "";
  if (base === "IRT" && unit === "rial") return digits.length > 1 && digits.endsWith("0") ? digits.slice(0, -1) : digits;
  if (base === "IRR" && unit === "toman") return `${digits}0`;
  return digits;
}
