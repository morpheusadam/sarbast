import { type Fetcher, getJson, num, pos, rec, settledValues } from "./http";

export const CRYPTO_SYMBOLS = ["BTC", "ETH", "USDT", "BNB", "SOL"] as const;

export interface HourPoint {
  /** Hours before the latest point (0 = latest). */
  hoursAgo: number;
  value: number;
}

export interface CryptoData {
  quotes: Record<string, { price: number; changePct: number }>;
  /** Hourly closes, oldest first; a symbol is missing when its history request failed. */
  series: Record<string, HourPoint[]>;
  updatedAt: number;
  source: string;
}

const toSeries = (values: number[]): HourPoint[] =>
  values.map((value, i) => ({ hoursAgo: values.length - 1 - i, value }));

const BINANCE = "https://data-api.binance.vision/api/v3";
/** USDT has no dollar pair, so it is derived from the USDC/USDT price. */
const BINANCE_PAIRS: Record<string, string> = {
  BTC: "BTCUSDT",
  ETH: "ETHUSDT",
  BNB: "BNBUSDT",
  SOL: "SOLUSDT",
  USDT: "USDCUSDT",
};

export async function binance(f: Fetcher, now = Date.now()): Promise<CryptoData> {
  const pairs = Object.values(BINANCE_PAIRS);
  const url = `${BINANCE}/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(pairs))}`;
  const doc = await getJson(f, url);
  const bySymbol = new Map<string, Record<string, unknown>>();
  if (Array.isArray(doc))
    for (const row of doc) {
      const r = rec(row);
      if (r && typeof r.symbol === "string") bySymbol.set(r.symbol, r);
    }
  const quotes: CryptoData["quotes"] = {};
  const invert = (sym: string) => sym === "USDT";
  for (const sym of CRYPTO_SYMBOLS) {
    const row = bySymbol.get(BINANCE_PAIRS[sym] ?? "");
    const last = pos(row?.lastPrice);
    const chg = num(row?.priceChangePercent) ?? 0;
    if (last === undefined) continue;
    quotes[sym] = invert(sym) ? { price: 1 / last, changePct: -chg } : { price: last, changePct: chg };
  }
  if (Object.keys(quotes).length === 0) throw new Error("binance: no quotes");
  const hist = await settledValues(
    CRYPTO_SYMBOLS.map((sym) => getJson(f, `${BINANCE}/klines?symbol=${BINANCE_PAIRS[sym]}&interval=1h&limit=49`)),
  );
  const series: CryptoData["series"] = {};
  CRYPTO_SYMBOLS.forEach((sym, i) => {
    const rows = hist[i];
    if (!Array.isArray(rows)) return;
    const closes = rows
      .map((k) => (Array.isArray(k) ? pos(k[4]) : undefined))
      .filter((v): v is number => v !== undefined)
      .map((v) => (invert(sym) ? 1 / v : v));
    if (closes.length >= 2) series[sym] = toSeries(closes);
  });
  return { quotes, series, updatedAt: now, source: "binance" };
}

const GECKO = "https://api.coingecko.com/api/v3";
const GECKO_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  USDT: "tether",
  BNB: "binancecoin",
  SOL: "solana",
};

export async function coingecko(f: Fetcher, key: string | undefined, now = Date.now()): Promise<CryptoData> {
  const headers = key ? { "x-cg-demo-api-key": key } : undefined;
  const ids = Object.values(GECKO_IDS).join(",");
  const doc = rec(
    await getJson(f, `${GECKO}/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`, headers),
  );
  const quotes: CryptoData["quotes"] = {};
  for (const sym of CRYPTO_SYMBOLS) {
    const row = rec(doc?.[GECKO_IDS[sym] ?? ""]);
    const price = pos(row?.usd);
    if (price !== undefined) quotes[sym] = { price, changePct: num(row?.usd_24h_change) ?? 0 };
  }
  if (Object.keys(quotes).length === 0) throw new Error("coingecko: no quotes");
  const hist = await settledValues(
    CRYPTO_SYMBOLS.map((sym) =>
      getJson(f, `${GECKO}/coins/${GECKO_IDS[sym]}/market_chart?vs_currency=usd&days=2`, headers),
    ),
  );
  const series: CryptoData["series"] = {};
  CRYPTO_SYMBOLS.forEach((sym, i) => {
    const prices = rec(hist[i])?.prices;
    if (!Array.isArray(prices)) return;
    const values = prices
      .map((p) => (Array.isArray(p) ? pos(p[1]) : undefined))
      .filter((v): v is number => v !== undefined)
      .slice(-49);
    if (values.length >= 2) series[sym] = toSeries(values);
  });
  return { quotes, series, updatedAt: now, source: "coingecko" };
}
