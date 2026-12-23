/**
 * Deterministic mock market data for the Home dashboard (no network).
 * Every series derives from a fixed seed and a fixed anchor date, so the
 * widgets and their tests are stable. Replace with a live feed later.
 */

export type GoldRange = "1w" | "1m" | "3m" | "1y";
export type GoldUnit = "gram18" | "ounce";
export type MetalId = "gold18" | "gold24" | "silver" | "platinum" | "palladium" | "copper";
export type MetalUnit = "g" | "oz" | "kg";

export interface SeriesPoint {
  /** ISO date YYYY-MM-DD. */
  date: string;
  /** USD in the requested unit. */
  price: number;
}

export interface MetalQuote {
  id: MetalId;
  unit: MetalUnit;
  /** Latest price in USD per `unit`. */
  price: number;
  /** Change versus the previous day, percent. */
  changePct: number;
  /** Last 30 daily closes, oldest first. */
  spark: number[];
}

export const GOLD_RANGES: readonly GoldRange[] = ["1w", "1m", "3m", "1y"];

export const RANGE_DAYS: Record<GoldRange, number> = { "1w": 7, "1m": 30, "3m": 90, "1y": 365 };

/** Fixed "today" of the mock feed. */
export const ANCHOR_DATE = "2026-12-23";
const HISTORY_DAYS = 365;
const SPARK_DAYS = 30;
const GRAMS_PER_OUNCE = 31.1034768;

/** mulberry32: small, fast, seedable PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Approximate standard normal from the PRNG (sum of uniforms). */
function gauss(rand: () => number): number {
  let s = 0;
  for (let i = 0; i < 6; i++) s += rand();
  return (s - 3) * Math.SQRT2;
}

/** Geometric random walk ending exactly at `end`, `n` points (oldest first). */
function walk(seed: number, n: number, end: number, dailyVol: number, drift: number): number[] {
  const rand = mulberry32(seed);
  const raw = [1];
  for (let i = 1; i < n; i++) raw.push((raw[i - 1] ?? 1) * Math.exp(drift + dailyVol * gauss(rand)));
  const scale = end / (raw[n - 1] ?? 1);
  return raw.map((v) => v * scale);
}

function isoDaysBefore(anchor: string, days: number): string {
  const d = new Date(`${anchor}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const round2 = (v: number) => Math.round(v * 100) / 100;

const GOLD_OUNCE_END = 2684.5;
const goldOunceHistory = walk(20261223, HISTORY_DAYS, GOLD_OUNCE_END, 0.0072, 0.0004);

/** Gold price series for a range, USD per ounce or per gram of 18k (75%). Oldest first. */
export function goldSeries(range: GoldRange, unit: GoldUnit): SeriesPoint[] {
  const days = RANGE_DAYS[range];
  const start = HISTORY_DAYS - days;
  const k = unit === "ounce" ? 1 : (0.75 / GRAMS_PER_OUNCE);
  return goldOunceHistory.slice(start).map((v, i) => ({
    date: isoDaysBefore(ANCHOR_DATE, days - 1 - i),
    price: round2(v * k),
  }));
}

export interface SeriesChange {
  current: number;
  abs: number;
  pct: number;
}

/** Latest price plus absolute and percent change over the whole series. */
export function seriesChange(series: readonly SeriesPoint[]): SeriesChange {
  const first = series[0]?.price ?? 0;
  const current = series[series.length - 1]?.price ?? 0;
  const abs = round2(current - first);
  return { current, abs, pct: first === 0 ? 0 : round2((abs / first) * 100) };
}

interface MetalSpec {
  id: MetalId;
  unit: MetalUnit;
  seed: number;
  end: number;
  vol: number;
}

const METALS: readonly MetalSpec[] = [
  { id: "gold18", unit: "g", seed: 101, end: round2((GOLD_OUNCE_END * 0.75) / GRAMS_PER_OUNCE), vol: 0.0072 },
  { id: "gold24", unit: "g", seed: 102, end: round2(GOLD_OUNCE_END / GRAMS_PER_OUNCE), vol: 0.0072 },
  { id: "silver", unit: "oz", seed: 103, end: 30.85, vol: 0.013 },
  { id: "platinum", unit: "oz", seed: 104, end: 958.2, vol: 0.011 },
  { id: "palladium", unit: "oz", seed: 105, end: 982.4, vol: 0.016 },
  { id: "copper", unit: "kg", seed: 106, end: 9.12, vol: 0.009 },
];

/** Latest quotes for every metal, with a 30-day sparkline each. Deterministic. */
export function metalQuotes(): MetalQuote[] {
  return METALS.map((m) => {
    const spark = walk(m.seed, SPARK_DAYS, m.end, m.vol, 0).map(round2);
    const last = spark[spark.length - 1] ?? 0;
    const prev = spark[spark.length - 2] ?? last;
    return {
      id: m.id,
      unit: m.unit,
      price: last,
      changePct: prev === 0 ? 0 : round2(((last - prev) / prev) * 100),
      spark,
    };
  });
}
