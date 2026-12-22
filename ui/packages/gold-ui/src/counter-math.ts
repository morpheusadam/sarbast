import { type DecStr, decCmp, decDiv, decMul, decSub, decSum } from "@sarbast/client-core";
import type { CounterPayment, GoldTag, Karat, KaratRate } from "@sarbast/client-gold";
import { toGrams, toMinor } from "./lib";

/** The made-goods options that change what a counter line costs (TP-256). */
export type MadeSale = {
  charge_by_count?: boolean;
  round_amount?: boolean;
  stone_not_in_total?: boolean;
  auto_discount_pct?: string;
  default_profit_pct?: string;
};

export interface Line {
  tag: GoldTag;
  discount: string;
  /** The seller's profit percent on metal + wage; "" = the made-goods default. */
  profit: string;
}

/** A silver or platinum item sold by weight, without a tag. `rate` is the price of a gram of the piece. */
export interface Extra {
  metal: "silver" | "platinum";
  weight: DecStr;
  fineness: DecStr;
  rate: string;
  discount: string;
}

/** The price of a gram of the piece from the daily rate of fine metal. */
export const pieceRate = (fineRate: string, fineness: string): string =>
  decDiv(decMul(fineRate, fineness, 3), "1000", 0);

export const extraMetal = (e: Extra): string => decMul(e.weight, e.rate, 0);
export const extraTotal = (e: Extra): string => decSub(extraMetal(e), toMinor(e.discount) ?? "0");

export interface Trade {
  weight: DecStr;
  karat: Karat;
  pct: DecStr;
  value: string;
}

export type Method = CounterPayment["method"];
export const METHODS: readonly Method[] = ["cash", "card", "transfer"];

export const rateOf = (rates: readonly KaratRate[] | undefined, karat: Karat) => rates?.find((r) => r.karat === karat);

/** The making charge of a piece whose metal is worth `metal`. */
export function tagWage(tag: GoldTag, metal: string, byCount = false): DecStr {
  if (byCount && tag.wage_mode === "per_gram") return decMul(tag.wage.minor, String(tag.count ?? 1), 0) as DecStr;
  if (tag.wage_mode === "per_gram") return decMul(tag.weight, tag.wage.minor, 0) as DecStr;
  if (tag.wage_mode === "percent") return decMul(decMul(metal, tag.wage_percent ?? "0", 3), "0.01", 0) as DecStr;
  return tag.wage.minor as string as DecStr;
}

/** The profit percent a line charges: the typed one, else the default; a bad entry counts as none. */
export function profitPct(line: Line, made?: MadeSale): string {
  const typed = line.profit.trim();
  const pct = typed === "" ? (made?.default_profit_pct ?? "0") : toGrams(typed);
  return pct === null || decCmp(pct, "0") < 0 ? "0" : pct;
}

/** Metal + wage (per gram, fixed or percent) + seller profit + stone − discount, in minor units. */
export function lineParts(line: Line, rates: readonly KaratRate[] | undefined, made?: MadeSale) {
  const sell = rateOf(rates, line.tag.karat)?.sell.minor ?? "0";
  const metal = decMul(line.tag.weight, sell, 0);
  const wage = tagWage(line.tag, metal, made?.charge_by_count === true);
  const stone = line.tag.stone.minor;
  const profit = decDiv(decMul(decSum([metal, wage]), profitPct(line, made), 6), "100", 0);
  let discount = toMinor(line.discount) ?? "0";
  // automatic discount: applies to a line whose discount was left empty; a typed discount wins
  const autoPct = made?.auto_discount_pct;
  if (line.discount.trim() === "" && autoPct !== undefined && decCmp(autoPct, "0") > 0)
    discount = decDiv(decMul(decSum([metal, wage, profit, stone]), autoPct, 6), "100", 0);
  // stones shown on the line but not charged: the server total matches by taking them off as discount
  if (made?.stone_not_in_total === true && decCmp(stone, "0") > 0) discount = decSum([discount, stone]);
  let total = decSub(decSum([metal, wage, profit, stone]), discount);
  if (made?.round_amount === true && decCmp(total, "0") > 0) {
    // round down to whole thousands by adding the remainder to the discount, so the server total matches
    const rest = (BigInt(total) % 1000n).toString();
    discount = decSum([discount, rest]);
    total = decSub(total, rest);
  }
  return { sell, metal, wage, profit, stone, discount, total };
}

/** Old gold taken back: weight × buy rate × (1 − deduction %), whole dinars. */
export function tradeValue(weight: string, buyMinor: string, pct: string): string {
  return decDiv(decMul(decMul(weight, buyMinor, 6), decSub("100", pct), 6), "100", 0);
}

/** Weight expressed in grams of the reference karat (gold setting `ref_karat`, 21 by default). */
export function equivRef(weight: string, karat: Karat, ref: Karat = 21) {
  return decDiv(decMul(weight, String(karat), 3), String(ref), 3);
}

/** What the customer hands over per method, as typed text. */
export type Tenders = Record<Method, string>;
export const NO_TENDERS: Tenders = { cash: "", card: "", transfer: "" };

export const tenderSum = (t: Tenders) => decSum(METHODS.map((m) => toMinor(t[m]) ?? "0"));

/** An optional amount field: empty means none (fine); non-empty text must be a number. */
const badAmount = (text: string): boolean => text.trim() !== "" && toMinor(text) === null;

/** Where typed counter text cannot be read. These never count as 0: the post is blocked until fixed. */
export interface CounterTextErrors {
  tenders: Method[];
  lineDiscounts: number[];
  lineProfits: number[];
  extraDiscounts: number[];
  any: boolean;
}

export function counterTextErrors(lines: readonly Line[], extras: readonly Extra[], t: Tenders): CounterTextErrors {
  const tenders = METHODS.filter((m) => badAmount(t[m]));
  const lineDiscounts = lines.flatMap((l, n) => (badAmount(l.discount) ? [n] : []));
  const lineProfits = lines.flatMap((l, n) => {
    const typed = l.profit.trim();
    if (typed === "") return [];
    const pct = toGrams(typed);
    return pct === null || decCmp(pct, "0") < 0 ? [n] : [];
  });
  const extraDiscounts = extras.flatMap((e, n) => (badAmount(e.discount) ? [n] : []));
  return {
    tenders,
    lineDiscounts,
    lineProfits,
    extraDiscounts,
    any: tenders.length + lineDiscounts.length + lineProfits.length + extraDiscounts.length > 0,
  };
}
