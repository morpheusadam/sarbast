import type { GoldRange, GoldUnit, MetalId, MetalUnit, SeriesPoint } from "../home/market-data";
import { RANGE_DAYS } from "../home/market-data";
import { daysAgoIso, isoDay, readHistory } from "./history";
import type { HourPoint } from "./providers/crypto";
import type { MetalCode, MetalPrices } from "./providers/metals";

export const GRAMS_PER_OUNCE = 31.1035;
const POUNDS_PER_KG = 2.20462262;
const DAY_MS = 86_400_000;
const KARAT_18 = 0.75;

/** Gold price per gram from the ounce price; karat purity 1 = 24k. */
export const ounceToGram = (ounce: number, purity = 1): number => (ounce / GRAMS_PER_OUNCE) * purity;

export const goldUnitPrice = (ounce: number, unit: GoldUnit): number =>
  unit === "ounce" ? ounce : ounceToGram(ounce, KARAT_18);

/** Days to have in history for a gold range: daily up to 3M, then thinner so the 1Y seed stays small. */
export function goldDates(range: GoldRange, now = Date.now()): string[] {
  const span = RANGE_DAYS[range];
  const step = range === "1y" ? 7 : range === "3m" ? 3 : 1;
  const out: string[] = [];
  for (let n = 1; n < span; n += step) out.push(daysAgoIso(n, now));
  return out;
}

/** Past days every dashboard widget wants: the last week plus a 30-day sparkline. */
export function baseDates(now = Date.now()): string[] {
  const out: string[] = [];
  for (let n = 1; n <= 30; n += n < 8 ? 1 : 3) out.push(daysAgoIso(n, now));
  return out;
}

function dailyPoints(code: string, live: number | undefined, span: number, now: number): Array<[string, number]> {
  const today = isoDay(now);
  const from = daysAgoIso(span - 1, now);
  const all = readHistory(code);
  const map = new Map<string, number>();
  for (const [d, v] of Object.entries(all)) if (d >= from && d <= today) map.set(d, v);
  if (live !== undefined) map.set(today, live);
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

/** Gold history in the chosen unit, oldest first; empty until at least two days are known. */
export function liveGoldSeries(range: GoldRange, unit: GoldUnit, live: number | undefined, now = Date.now()): SeriesPoint[] {
  const pts = dailyPoints("XAU", live, RANGE_DAYS[range], now);
  if (pts.length < 2) return [];
  return pts.map(([date, v]) => ({ date, price: Math.round(goldUnitPrice(v, unit) * 100) / 100 }));
}

export interface LiveMetal {
  id: MetalId;
  unit: MetalUnit;
  price: number;
  /** Versus the previous recorded day; null while no earlier day is known. */
  changePct: number | null;
  spark: number[];
}

interface MetalSpec {
  id: MetalId;
  unit: MetalUnit;
  code: MetalCode;
  convert: (v: number) => number;
}

const METAL_SPECS: readonly MetalSpec[] = [
  { id: "gold18", unit: "g", code: "XAU", convert: (v) => ounceToGram(v, KARAT_18) },
  { id: "gold24", unit: "g", code: "XAU", convert: (v) => ounceToGram(v) },
  { id: "silver", unit: "oz", code: "XAG", convert: (v) => v },
  { id: "platinum", unit: "oz", code: "XPT", convert: (v) => v },
  { id: "palladium", unit: "oz", code: "XPD", convert: (v) => v },
  { id: "copper", unit: "kg", code: "HG", convert: (v) => v * POUNDS_PER_KG },
];

export function liveMetalQuotes(prices: MetalPrices, now = Date.now()): LiveMetal[] {
  const out: LiveMetal[] = [];
  for (const m of METAL_SPECS) {
    const live = prices[m.code];
    if (live === undefined) continue;
    const pts = dailyPoints(m.code, live, 30, now);
    const values = pts.map(([, v]) => m.convert(v));
    const prev = pts.length >= 2 ? values[values.length - 2] : undefined;
    const price = m.convert(live);
    out.push({
      id: m.id,
      unit: m.unit,
      price,
      changePct: prev ? ((price - prev) / prev) * 100 : null,
      spark: values.length >= 2 ? values : [],
    });
  }
  return out;
}

const DXY_CODES = ["EUR", "JPY", "GBP", "CAD", "SEK", "CHF"] as const;

/** ICE dollar index from the six currencies it is made of. */
export function dollarIndex(r: Readonly<Record<string, number | undefined>>): number | undefined {
  const [eur, jpy, gbp, cad, sek, chf] = DXY_CODES.map((c) => r[c]);
  if (!eur || !jpy || !gbp || !cad || !sek || !chf) return undefined;
  const eurUsd = 1 / eur;
  const gbpUsd = 1 / gbp;
  return 50.14348112 * eurUsd ** -0.576 * jpy ** 0.136 * gbpUsd ** -0.119 * cad ** 0.091 * sek ** 0.042 * chf ** 0.036;
}

/** What the widget shows for a symbol: USD = dollar index, EUR = dollars per euro, others = units per dollar. */
export function fiatValue(symbol: string, r: Readonly<Record<string, number | undefined>>): number | undefined {
  if (symbol === "USD") return dollarIndex(r);
  const v = r[symbol];
  if (!v) return undefined;
  return symbol === "EUR" ? 1 / v : v;
}

export interface LiveRow {
  price: number;
  change24h: number | null;
  series: HourPoint[] | undefined;
  /** The user's own market rate is used instead of the provider's. */
  manual: boolean;
}

export function liveFiatRow(
  symbol: string,
  rates: Readonly<Record<string, number>>,
  manualCodes: ReadonlySet<string>,
  now = Date.now(),
): LiveRow | undefined {
  const price = fiatValue(symbol, rates);
  if (price === undefined) return undefined;
  const parts = symbol === "USD" ? DXY_CODES : [symbol];
  const manual = parts.some((c) => manualCodes.has(c));
  if (manual) return { price, change24h: null, series: undefined, manual: true };
  const today = isoDay(now);
  const points: Array<[string, number]> = [];
  const dates = new Set<string>();
  for (const code of parts) for (const d of Object.keys(readHistory(code))) dates.add(d);
  for (const d of [...dates].sort()) {
    if (d >= today || d < daysAgoIso(8, now)) continue;
    const day: Record<string, number | undefined> = {};
    for (const code of parts) day[code] = readHistory(code)[d];
    const v = fiatValue(symbol, day);
    if (v !== undefined) points.push([d, v]);
  }
  const prev = points[points.length - 1]?.[1];
  const series: HourPoint[] | undefined =
    points.length >= 1
      ? [...points, [today, price] as [string, number]].map(([d, v]) => ({
          hoursAgo: Math.round((Date.parse(today) - Date.parse(d)) / DAY_MS) * 24,
          value: v,
        }))
      : undefined;
  return { price, change24h: prev ? (price / prev - 1) * 100 : null, series, manual: false };
}
