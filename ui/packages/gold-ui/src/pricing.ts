import { decAdd, decCmp, decDiv, decIsZero, decMul, decRound, decSub, parseUserDecimal } from "@sarbast/client-core";

/** Inputs of the price-setting form (Tahesab قیمت‌گذاری); every number is typed text. */
export interface PricingInput {
  workWeight: string;
  stoneWeight: string;
  baseWage: string;
  metalPrice: string;
  goldPercent: string;
  profitTotal: string;
  profitGold: string;
  profitWage: string;
  profitStone: string;
  stonePrice: string;
  platingWage: string;
  /** Do not take the stone weight off the work weight. */
  ignoreStoneWeight: boolean;
  /** Round the sale wage to a multiple of 10^n (0 = no rounding). */
  roundDigits: 0 | 3 | 4;
}

export interface PricingResult {
  netWeight: string;
  goldWeight: string;
  goldValue: string;
  wageTotal: string;
  stoneTotal: string;
  saleWage: string;
  saleWagePerGram: string;
}

const num = (text: string): string | null => (text.trim() ? parseUserDecimal(text) : "0");

/** `value` plus `pct` percent. */
const withProfit = (value: string, pct: string): string =>
  decMul(decMul(value, decAdd("100", pct), 6), "0.01", 6);

/** Round to a multiple of 10^digits; half goes up. */
function roundTo(value: string, digits: number): string {
  if (digits === 0) return decRound(value, 0);
  const unit = `1${"0".repeat(digits)}`;
  return decMul(decRound(decDiv(value, unit, 4), 0), unit, 0);
}

/** The sale price of a piece, in decimal arithmetic; `null` while an input is not a number. */
export function priceOf(input: PricingInput): PricingResult | null {
  const v = {
    work: num(input.workWeight),
    stone: num(input.stoneWeight),
    wage: num(input.baseWage),
    metal: num(input.metalPrice),
    percent: num(input.goldPercent),
    pTotal: num(input.profitTotal),
    pGold: num(input.profitGold),
    pWage: num(input.profitWage),
    pStone: num(input.profitStone),
    stonePrice: num(input.stonePrice),
    plating: num(input.platingWage),
  };
  const all = Object.values(v);
  if (all.some((x) => x === null)) return null;
  const n = v as Record<keyof typeof v, string>;
  const deducted = input.ignoreStoneWeight ? "0" : n.stone;
  const rawNet = decSub(n.work, deducted);
  const netWeight = decCmp(rawNet, "0") < 0 ? "0" : rawNet;
  const goldWeight = decMul(netWeight, decMul(n.percent, "0.01", 6), 4);
  const goldValue = decRound(withProfit(decMul(goldWeight, n.metal, 4), n.pGold), 0);
  const wageTotal = decRound(withProfit(decAdd(decMul(netWeight, n.wage, 4), n.plating), n.pWage), 0);
  const stoneTotal = decRound(withProfit(n.stonePrice, n.pStone), 0);
  const saleWage = roundTo(withProfit(decAdd(wageTotal, stoneTotal), n.pTotal), input.roundDigits);
  const saleWagePerGram = decIsZero(netWeight) ? "0" : decRound(decDiv(saleWage, netWeight, 4), 0);
  return { netWeight, goldWeight, goldValue, wageTotal, stoneTotal, saleWage, saleWagePerGram };
}
