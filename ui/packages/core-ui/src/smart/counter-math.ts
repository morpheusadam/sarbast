/** The sums and the change of the counter sale: integer minor units only. */
import { decCmp, parseUserDecimal } from "@sarbast/client-core";

import { lineSum, invoiceSum } from "../shop-invoice-math";

export interface CartLine {
  item: string;
  /** Decimal text. */
  qty: string;
  /** Minor units. */
  price: string;
  /** Sold by the pack: the quantity counts packs and the price is one pack's. */
  pack?: boolean;
  /** The price is the goods' own, not one read off a label: it follows the customer's price list. */
  auto?: boolean;
}

export type PayWay = "cash" | "card" | "mixed" | "credit";

export const cartTotal = (lines: readonly CartLine[], rates: readonly string[]) =>
  invoiceSum(
    lines.map((l) => lineSum(l.qty, BigInt(l.price || "0"), 0n)),
    0n,
    rates,
  );

export interface Split {
  cash: bigint;
  card: bigint;
  /** Money to give back to the customer. */
  change: bigint;
  /** Still owed; only a sale on account may leave any. */
  owed: bigint;
}

/** `given` is the cash handed over; null means the exact amount. */
export function split(total: bigint, way: PayWay, given: bigint | null): Split {
  if (way === "card") return { cash: 0n, card: total, change: 0n, owed: 0n };
  if (way === "credit") {
    const cash = given === null ? 0n : given > total ? total : given;
    return { cash, card: 0n, change: 0n, owed: total - cash };
  }
  const handed = given ?? total;
  const cash = handed > total ? total : handed;
  const rest = total - cash;
  return way === "mixed"
    ? { cash, card: rest, change: handed - cash, owed: 0n }
    : { cash, card: 0n, change: handed - cash, owed: rest };
}

/** A typed quantity (any digits) as plain decimal text; null when it is empty, zero or not a number. */
export function typedQty(qty: string): string | null {
  const q = parseUserDecimal(qty);
  return q !== null && decCmp(q, "0") > 0 ? q : null;
}

/** One more (or less) of a quantity, keeping its decimals. */
export function step(qty: string, by: 1 | -1): string {
  const [whole = "0", frac] = (typedQty(qty) ?? "0").split(".");
  const next = Number(whole) + by;
  if (next < 0 || (next === 0 && !frac)) return qty;
  return frac ? `${next}.${frac}` : String(next);
}
