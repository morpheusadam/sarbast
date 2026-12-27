/**
 * Deterministic mock market series for the Home currencies widget. No network: each symbol gets a
 * seeded random walk (own small PRNG) that mean-reverts around a realistic level, so the same
 * numbers show on every load and in tests.
 */

export type CurrencyMode = "fiat" | "crypto";

export interface CurrencyDef {
  symbol: string;
  /** Catalog key of the display name. */
  nameKey: string;
  /** Market pair shown next to the price (Latin, rendered left-to-right). */
  pair: string;
  /** Typical level the series wanders around. */
  base: number;
  /** Step volatility, as a fraction of the level per hour. */
  vol: number;
  /** Fraction digits when printing the price. */
  decimals: number;
}

export const CURRENCY_SETS: Readonly<Record<CurrencyMode, readonly CurrencyDef[]>> = {
  fiat: [
    { symbol: "USD", nameKey: "core.home.currencies.name.usd", pair: "DXY", base: 104.2, vol: 0.0006, decimals: 2 },
    { symbol: "EUR", nameKey: "core.home.currencies.name.eur", pair: "EUR/USD", base: 1.085, vol: 0.0007, decimals: 4 },
    { symbol: "IQD", nameKey: "core.home.currencies.name.iqd", pair: "USD/IQD", base: 1310, vol: 0.0009, decimals: 0 },
    { symbol: "TRY", nameKey: "core.home.currencies.name.try", pair: "USD/TRY", base: 34.5, vol: 0.0012, decimals: 2 },
    {
      symbol: "AED",
      nameKey: "core.home.currencies.name.aed",
      pair: "USD/AED",
      base: 3.6725,
      vol: 0.00015,
      decimals: 4,
    },
    {
      symbol: "IRR",
      nameKey: "core.home.currencies.name.irr",
      pair: "USD/IRR",
      base: 1050000,
      vol: 0.0008,
      decimals: 0,
    },
  ],
  crypto: [
    { symbol: "BTC", nameKey: "core.home.currencies.name.btc", pair: "BTC/USD", base: 97000, vol: 0.0045, decimals: 2 },
    { symbol: "ETH", nameKey: "core.home.currencies.name.eth", pair: "ETH/USD", base: 3650, vol: 0.0055, decimals: 2 },
    { symbol: "USDT", nameKey: "core.home.currencies.name.usdt", pair: "USDT/USD", base: 1, vol: 0.0002, decimals: 4 },
    { symbol: "BNB", nameKey: "core.home.currencies.name.bnb", pair: "BNB/USD", base: 690, vol: 0.005, decimals: 2 },
    { symbol: "SOL", nameKey: "core.home.currencies.name.sol", pair: "SOL/USD", base: 215, vol: 0.0075, decimals: 2 },
  ],
};

/** More fiat codes the live-rate list can add (the ER-API feed quotes any code; these only carry sample levels). */
export const FIAT_EXTRA: readonly CurrencyDef[] = [
  { symbol: "GBP", nameKey: "core.home.currencies.name.gbp", pair: "GBP/USD", base: 1.27, vol: 0.0007, decimals: 4 },
  { symbol: "JPY", nameKey: "core.home.currencies.name.jpy", pair: "USD/JPY", base: 154, vol: 0.0008, decimals: 2 },
  { symbol: "CNY", nameKey: "core.home.currencies.name.cny", pair: "USD/CNY", base: 7.25, vol: 0.0003, decimals: 4 },
  { symbol: "SAR", nameKey: "core.home.currencies.name.sar", pair: "USD/SAR", base: 3.75, vol: 0.0001, decimals: 4 },
  { symbol: "KWD", nameKey: "core.home.currencies.name.kwd", pair: "USD/KWD", base: 0.307, vol: 0.0002, decimals: 4 },
  { symbol: "INR", nameKey: "core.home.currencies.name.inr", pair: "USD/INR", base: 84.8, vol: 0.0003, decimals: 2 },
  { symbol: "CAD", nameKey: "core.home.currencies.name.cad", pair: "USD/CAD", base: 1.41, vol: 0.0005, decimals: 4 },
  { symbol: "CHF", nameKey: "core.home.currencies.name.chf", pair: "USD/CHF", base: 0.89, vol: 0.0006, decimals: 4 },
  { symbol: "AFN", nameKey: "core.home.currencies.name.afn", pair: "USD/AFN", base: 69, vol: 0.0006, decimals: 2 },
  { symbol: "PKR", nameKey: "core.home.currencies.name.pkr", pair: "USD/PKR", base: 278, vol: 0.0004, decimals: 2 },
];

/** Hourly points: 48 hours of history, so the last value vs 24 points back is the 24h change. */
export const SERIES_POINTS = 49;
const DAY_STEPS = 24;

export interface SeriesPoint {
  /** Hours before "now" (0 = latest). */
  hoursAgo: number;
  value: number;
}

/** mulberry32: tiny seeded PRNG returning floats in [0, 1). */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSymbol(symbol: string): number {
  let h = 2166136261;
  for (let i = 0; i < symbol.length; i++) {
    h ^= symbol.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Two uniforms to one standard normal (Box-Muller). */
function gauss(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

export function findCurrency(symbol: string): CurrencyDef | undefined {
  return [...CURRENCY_SETS.fiat, ...FIAT_EXTRA, ...CURRENCY_SETS.crypto].find((c) => c.symbol === symbol);
}

const cache = new Map<string, SeriesPoint[]>();

/** The 48h hourly series of one symbol, oldest first. Same input, same output. */
export function getSeries(symbol: string): SeriesPoint[] {
  const hit = cache.get(symbol);
  if (hit) return hit;
  const def = findCurrency(symbol);
  const base = def?.base ?? 1;
  const vol = def?.vol ?? 0.001;
  const rng = makeRng(hashSymbol(symbol));
  const points: SeriesPoint[] = [];
  // Start a little off the base, then walk with a pull back toward it.
  let level = base * (1 + gauss(rng) * vol * 4);
  for (let i = 0; i < SERIES_POINTS; i++) {
    const pull = (base - level) * 0.04;
    level = Math.max(base * 0.5, level + pull + base * vol * gauss(rng));
    points.push({ hoursAgo: SERIES_POINTS - 1 - i, value: level });
  }
  cache.set(symbol, points);
  return points;
}

export interface Quote {
  price: number;
  /** Percent change over the last 24 hours. */
  change24h: number;
}

export function getQuote(symbol: string): Quote {
  const s = getSeries(symbol);
  const last = s[s.length - 1]?.value ?? 0;
  const prev = s[s.length - 1 - DAY_STEPS]?.value ?? last;
  return { price: last, change24h: prev === 0 ? 0 : (last / prev - 1) * 100 };
}
