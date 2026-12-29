import { decCmp, decMul, parseUserDecimal, vatOf, type Item } from "@sarbast/client-core";
import { currencyScale } from "@sarbast/i18n";
import { baseEquivalent, parseRate } from "./fx-math";
import { toMinor } from "./ui";

/** One line of the shop invoice form, as typed. */
export interface ShopLine {
  key: number;
  /** Empty when the line is only words. */
  item: string;
  words: string;
  qty: string;
  /** null = the item's own price, whatever the currency of the invoice. */
  price: string | null;
  discount: string;
  /** Sold by the pack: quantity and price are per pack. */
  pack: boolean;
  /** Empty follows the invoice. */
  warehouse: string;
  seller: string;
  tax: string;
}

export const shopLine = (key: number, patch: Partial<ShopLine> = {}): ShopLine => ({
  key,
  item: "",
  words: "",
  qty: "1",
  price: null,
  discount: "",
  pack: false,
  warehouse: "",
  seller: "",
  tax: "",
  ...patch,
});

/** Minor units as the text a person would type: 1250 of a two-decimal currency is "12.5". */
export function typedAmount(minor: bigint | string, unit: string): string {
  const scale = currencyScale(unit);
  const digits = String(minor).padStart(scale + 1, "0");
  if (!scale) return digits;
  return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`.replace(/\.?0+$/, "");
}

/** Minor units of the base currency in another one, half up; null without a usable rate. */
export function fromBase(baseMinor: bigint, unit: string, rate: string, base: string): bigint | null {
  const r = parseRate(rate);
  if (!r) return null;
  const num = baseMinor * 10n ** BigInt(currencyScale(unit) + r.frac);
  const den = r.digits * 10n ** BigInt(currencyScale(base));
  return (num + den / 2n) / den;
}

/** `minor` of `from` in `to`, through the base currency; `rateOf` gives base units per one unit of a currency. */
export function convertMinor(
  minor: bigint,
  from: string,
  to: string,
  base: string,
  rateOf: (unit: string) => string,
): bigint | null {
  if (from === to) return minor;
  const inBase = from === base ? minor : baseEquivalent(minor, from, rateOf(from), base);
  if (inBase === null || to === base) return inBase;
  return fromBase(inBase, to, rateOf(to), base);
}

/** The item's own price for this document and this way of selling; null when it cannot be told. */
export function ownPrice(
  item: Item,
  kind: "sale" | "purchase",
  pack: boolean,
  to: (minor: bigint, unit: string) => bigint | null,
): bigint | null {
  const one = kind === "sale" ? item.price : item.cost;
  if (!pack || !item.pack) return to(BigInt(one.minor), one.unit);
  if (kind === "sale" && item.pack.price) return to(BigInt(item.pack.price.minor), item.pack.price.unit);
  return to(BigInt(decMul(item.pack.size, one.minor, 0)), one.unit);
}

/** Shares `amount` over the lines by their totals, exactly as the server does; the last line takes the rounding. */
export function shareOut(amount: bigint, totals: readonly bigint[]): bigint[] {
  const sum = totals.reduce((a, b) => a + b, 0n);
  if (sum <= 0n) return totals.map(() => 0n);
  let seen = 0n;
  let given = 0n;
  return totals.map((v) => {
    seen += v;
    const share = (amount * seen) / sum - given;
    given += share;
    return share;
  });
}

export interface LineSum {
  gross: bigint;
  discount: bigint;
  /** After its own discount, before the shared one. */
  net: bigint;
}

export function lineSum(qty: string, price: bigint | null, discount: bigint): LineSum {
  const q = parseUserDecimal(qty);
  const gross = q === null || price === null || decCmp(q, "0") <= 0 ? 0n : BigInt(decMul(q, String(price), 0));
  return { gross, discount, net: gross - discount };
}

/** Totals of the invoice in its own currency. `rates` holds the tax percent of each line. */
export function invoiceSum(lines: readonly LineSum[], whole: bigint, rates: readonly string[]) {
  const shares = shareOut(
    whole,
    lines.map((l) => l.net),
  );
  const subtotal = lines.reduce((a, l) => a + l.gross, 0n);
  const discount = lines.reduce((a, l) => a + l.discount, whole);
  const tax = lines.reduce((a, l, n) => a + BigInt(vatOf(String(l.net - (shares[n] ?? 0n)), rates[n] || "0")), 0n);
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}

/** A typed discount: an amount, or a percent of what it is taken from. null when it is not a number. */
export function discountText(text: string, unit: string, of: bigint): bigint | null {
  const clean = text.trim();
  if (!clean) return 0n;
  const percent = /^(.*?)\s*[%٪]$/.exec(clean);
  if (!percent) {
    const minor = toMinor(clean, unit);
    return minor === null ? null : BigInt(minor);
  }
  const p = parseUserDecimal(percent[1] ?? "");
  if (p === null || decCmp(p, "0") < 0 || decCmp(p, "100") > 0) return null;
  return BigInt(vatOf(String(of), p));
}
