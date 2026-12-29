import { currencyScale } from "@sarbast/i18n";

/** Parse a typed rate ("3,6725", Persian digits allowed upstream) into digits and a fraction length; null when not a positive number. */
export function parseRate(text: string): { digits: bigint; frac: number } | null {
  const clean = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const [whole = "0", frac = ""] = clean.split(".");
  const digits = BigInt(whole + frac);
  return digits > 0n ? { digits, frac: frac.length } : null;
}

/** A rate as the server reads it: the one on screen, with a decimal comma written as a point. */
export function wireRate(typed: string | undefined, table: string | undefined): string {
  return (typed || table || "").trim().replace(",", ".");
}

/**
 * The base-currency equivalent, in base minor units, of an amount in another currency:
 * amount x rate (base units per 1 unit), half away from zero. null when the rate is not usable.
 */
export function baseEquivalent(amountMinor: bigint, unit: string, rate: string, base: string): bigint | null {
  const r = parseRate(rate);
  if (!r) return null;
  const num = r.digits * amountMinor * 10n ** BigInt(currencyScale(base));
  const den = 10n ** BigInt(r.frac) * 10n ** BigInt(currencyScale(unit));
  const half = den / 2n;
  return num >= 0n ? (num + half) / den : -((-num + half) / den);
}

/** The other way: what a base amount is worth in `unit` at `rate` (base units per 1 unit). */
export function fromBase(baseMinor: bigint, unit: string, rate: string, base: string): bigint | null {
  const r = parseRate(rate);
  if (!r) return null;
  const num = baseMinor * 10n ** BigInt(r.frac) * 10n ** BigInt(currencyScale(unit));
  const den = r.digits * 10n ** BigInt(currencyScale(base));
  return (num + den / 2n) / den;
}

/** Currency codes, most recently used first (then the rest in their given order). */
export function recentFirst(codes: string[], recent: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of [...recent, ...codes]) {
    if (codes.includes(c) && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  }
  return out;
}

const RECENT_KEY = "sarbast.fx.recent";

export function loadRecent(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function rememberCurrency(code: string): void {
  try {
    const next = [code, ...loadRecent().filter((c) => c !== code)].slice(0, 6);
    globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* a private window may refuse storage: the chip order just does not persist */
  }
}
