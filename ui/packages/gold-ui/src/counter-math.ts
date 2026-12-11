import { type DecStr, decDiv, decMul, decSub, decSum } from "@sarbast/client-core";
import type { CounterPayment, GoldTag, Karat, KaratRate } from "@sarbast/client-gold";
import { toMinor } from "./lib";

export interface Line {
  tag: GoldTag;
  discount: string;
}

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
export function tagWage(tag: GoldTag, metal: string): DecStr {
  if (tag.wage_mode === "per_gram") return decMul(tag.weight, tag.wage.minor, 0) as DecStr;
  if (tag.wage_mode === "percent") return decMul(decMul(metal, tag.wage_percent ?? "0", 3), "0.01", 0) as DecStr;
  return tag.wage.minor as string as DecStr;
}

/** Metal + wage (per gram, fixed or percent) + stone − discount, in minor units. */
export function lineParts(line: Line, rates: readonly KaratRate[] | undefined) {
  const sell = rateOf(rates, line.tag.karat)?.sell.minor ?? "0";
  const metal = decMul(line.tag.weight, sell, 0);
  const wage = tagWage(line.tag, metal);
  const stone = line.tag.stone.minor;
  const discount = toMinor(line.discount) ?? "0";
  return { sell, metal, wage, stone, discount, total: decSub(decSum([metal, wage, stone]), discount) };
}

/** Old gold taken back: weight × buy rate × (1 − deduction %), whole dinars. */
export function tradeValue(weight: string, buyMinor: string, pct: string): string {
  return decDiv(decMul(decMul(weight, buyMinor, 6), decSub("100", pct), 6), "100", 0);
}

/** Weight expressed in 21k grams. */
export function equiv21(weight: string, karat: Karat) {
  return decDiv(decMul(weight, String(karat), 3), "21", 3);
}

/** What the customer hands over per method, as typed text. */
export type Tenders = Record<Method, string>;
export const NO_TENDERS: Tenders = { cash: "", card: "", transfer: "" };

export const tenderSum = (t: Tenders) => decSum(METHODS.map((m) => toMinor(t[m]) ?? "0"));
