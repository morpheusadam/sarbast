import { decCmp, decDiv, decMul, decSub, decSum, parseUserDecimal } from "@sarbast/client-core";
import type { GoldTag, KaratRate } from "@sarbast/client-gold";
import { lineParts } from "./counter-math";

/** Tahesab TBARCODE_PRICE "تنظيمات بيشتر": how the price of a scanned piece is worked out. Percentages are typed text. */
export type PriceOptions = {
  /** ارزش افزوده, % of wage + profit (+ gold when `vatOnGold`) */
  vatPct: string;
  /** ضريب, multiplies the whole price (1 = unchanged) */
  factor: string;
  /** درصد ساده / سنگ دار, the seller's profit % by kind of piece */
  profitPlainPct: string;
  profitStonePct: string;
  /** تخفیف اجرت, % off the wage */
  wageDiscountPct: string;
  /** محاسبه قيمت فلز */
  metal: boolean;
  /** رند گردد, round down to whole thousands */
  round: boolean;
  /** ضرب وزن پایه در قیمت فلز */
  baseWeight: boolean;
  /** پول سنگ */
  stone: boolean;
  /** محاسبه درصد طلایی */
  goldPct: boolean;
  /** پول سنگ بدون سود و مالیات */
  stonePlain: boolean;
  /** فقط از اجرت و درصد فروش استفاده شود */
  wageOnly: boolean;
  /** محاسبه ارزش افزوده بر قیمت طلا */
  vatOnGold: boolean;
};

export const PRICE_DEFAULTS: PriceOptions = {
  vatPct: "0",
  factor: "1",
  profitPlainPct: "0",
  profitStonePct: "0",
  wageDiscountPct: "0",
  metal: true,
  round: true,
  baseWeight: false,
  stone: true,
  goldPct: false,
  stonePlain: false,
  wageOnly: false,
  vatOnGold: false,
};

const KEY = "sarbast.gold.price.options";

export function readPriceOptions(): PriceOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<PriceOptions> | null;
    return { ...PRICE_DEFAULTS, ...(raw ?? {}) };
  } catch {
    return PRICE_DEFAULTS;
  }
}

export function savePriceOptions(options: PriceOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(options));
  } catch {
    // private mode: the options simply last for this session
  }
}

/** A typed percentage as a non-negative decimal; anything else counts as 0. */
function pct(text: string, fallback = "0"): string {
  const v = parseUserDecimal(text);
  return v !== null && !v.startsWith("-") ? v : fallback;
}

export type PriceBreakdown = {
  metal: string;
  goldPct: string;
  wage: string;
  profit: string;
  stone: string;
  vat: string;
  total: string;
  /** the price printed on the tag was used as it is */
  printed: boolean;
};

const take = (amount: string, percent: string) => decDiv(decMul(amount, percent, 6), "100", 0);

/** Price of one piece (whole minor units) under the chosen options; a printed price on the tag wins. */
export function priceOf(tag: GoldTag, rates: readonly KaratRate[] | undefined, o: PriceOptions): PriceBreakdown {
  const base = lineParts({ tag, discount: "", profit: "" }, rates);
  const printedMinor = tag.printed_price?.minor ?? "0";
  if (decCmp(printedMinor, "0") > 0)
    return {
      metal: "0",
      goldPct: "0",
      wage: "0",
      profit: "0",
      stone: "0",
      vat: "0",
      total: printedMinor,
      printed: true,
    };
  const useBase = o.baseWeight && decCmp(tag.base_weight ?? "0", "0") > 0;
  const metal = o.metal && !o.wageOnly ? decMul(useBase ? (tag.base_weight ?? "0") : tag.weight, base.sell, 0) : "0";
  const goldPct =
    o.goldPct && !o.wageOnly ? take(decMul(tag.weight, base.sell, 0), pct(tag.gold_pct_sale ?? "0")) : "0";
  const wage = decSub(base.wage, take(base.wage, pct(o.wageDiscountPct)));
  const stone = o.stone && !o.wageOnly ? tag.stone.minor : "0";
  const stoneTaxed = o.stonePlain ? "0" : stone;
  const profitPct = decCmp(tag.stone.minor, "0") > 0 ? pct(o.profitStonePct) : pct(o.profitPlainPct);
  const profit = take(decSum([metal, goldPct, wage, stoneTaxed]), profitPct);
  const vatBase = decSum([wage, profit, stoneTaxed, o.vatOnGold ? metal : "0", o.vatOnGold ? goldPct : "0"]);
  const vat = take(vatBase, pct(o.vatPct));
  let total = decMul(decSum([metal, goldPct, wage, profit, stone, vat]), pct(o.factor, "1"), 0);
  if (o.round && decCmp(total, "0") > 0) total = decSub(total, (BigInt(total) % 1000n).toString());
  return { metal, goldPct, wage, profit, stone, vat, total, printed: false };
}
