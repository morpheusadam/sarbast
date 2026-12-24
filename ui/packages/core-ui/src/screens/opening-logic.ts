import { type CurrencyRate, decMul, parseUserDecimal, toUserDecimal } from "@sarbast/client-core";

/** What is wrong with one opening line, so the row can say it inline (F5, UX-04). */
export type LineProblem = "ref" | "amount" | "base";

export interface LineCheck {
  ref: string;
  /** Amount parsed into minor units of its own unit; null when it is not a number. */
  amountMinor: string | null;
  foreign: boolean;
  /** Value in the base currency in minor units; only needed for foreign lines. */
  baseMinor: string | null;
}

const badAmount = (v: string | null) => v === null || v.startsWith("-") || /^0+$/.test(v);

/** The first problem of a non-empty line, in the order the user fills it in; null when it is fine. */
export function lineProblem(l: LineCheck): LineProblem | null {
  if (!l.ref) return "ref";
  if (badAmount(l.amountMinor)) return "amount";
  if (l.foreign && badAmount(l.baseMinor)) return "base";
  return null;
}

/**
 * Base-currency value of a foreign amount from the rate table: the plain rate of the code, the
 * latest dated row not after `date`. Returns "" when no rate is known so the user types it.
 * TODO(Phase 2): read the rate through the central rate service once it exists.
 */
export function baseFromRate(
  amount: string,
  unit: string,
  rates: readonly CurrencyRate[],
  date: string,
  baseScale: number,
): string {
  const n = parseUserDecimal(amount);
  if (n === null) return "";
  const rows = rates
    .filter((r) => r.code === unit && (!r.date || r.date <= date))
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
  const rate = rows.at(-1)?.rate;
  if (!rate) return "";
  return toUserDecimal(decMul(n, rate, baseScale));
}
