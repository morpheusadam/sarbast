import { type Fetcher, getJson, pos, rec, settledValues, toMs } from "./http";

/** XAU gold, XAG silver, XPT platinum, XPD palladium (USD per troy ounce); HG copper (USD per pound). */
export const METAL_CODES = ["XAU", "XAG", "XPT", "XPD", "HG"] as const;
export type MetalCode = (typeof METAL_CODES)[number];
export type MetalPrices = Partial<Record<MetalCode, number>>;

export interface MetalsData {
  prices: MetalPrices;
  /** Epoch milliseconds of the provider's own timestamp. */
  updatedAt: number;
  source: string;
}

const TROY_OUNCES_PER_POUND = 14.583333;

function finish(prices: MetalPrices, updatedAt: number, source: string): MetalsData {
  if (prices.XAU === undefined) throw new Error(`${source}: no gold price`);
  return { prices, updatedAt, source };
}

export async function goldApi(f: Fetcher, now = Date.now()): Promise<MetalsData> {
  const docs = await settledValues(
    METAL_CODES.map((c) => getJson(f, `https://api.gold-api.com/price/${c}`)),
  );
  const prices: MetalPrices = {};
  let at = 0;
  METAL_CODES.forEach((code, i) => {
    const d = rec(docs[i]);
    const p = pos(d?.price);
    if (p === undefined) return;
    prices[code] = p;
    at = Math.max(at, toMs(d?.updatedAt, now));
  });
  return finish(prices, at || now, "gold-api");
}

export async function metalsDev(f: Fetcher, key: string, now = Date.now()): Promise<MetalsData> {
  const url = `https://api.metals.dev/v1/latest?api_key=${encodeURIComponent(key)}&currency=USD&unit=toz`;
  const doc = rec(await getJson(f, url));
  const m = rec(doc?.metals);
  const copperPerOz = pos(m?.copper);
  const prices: MetalPrices = {};
  const set = (code: MetalCode, v: number | undefined) => {
    if (v !== undefined) prices[code] = v;
  };
  set("XAU", pos(m?.gold));
  set("XAG", pos(m?.silver));
  set("XPT", pos(m?.platinum));
  set("XPD", pos(m?.palladium));
  set("HG", copperPerOz === undefined ? undefined : copperPerOz * TROY_OUNCES_PER_POUND);
  return finish(prices, toMs(rec(doc?.timestamps)?.metal ?? doc?.timestamp, now), "metals-dev");
}

export async function metalpriceapi(f: Fetcher, key: string, now = Date.now()): Promise<MetalsData> {
  const url = `https://api.metalpriceapi.com/v1/latest?api_key=${encodeURIComponent(key)}&base=USD&currencies=XAU,XAG,XPT,XPD`;
  const doc = rec(await getJson(f, url));
  const rates = rec(doc?.rates);
  const prices: MetalPrices = {};
  for (const code of ["XAU", "XAG", "XPT", "XPD"] as const) {
    const direct = pos(rates?.[`USD${code}`]);
    const perUsd = pos(rates?.[code]);
    const p = direct ?? (perUsd === undefined ? undefined : 1 / perUsd);
    if (p !== undefined) prices[code] = p;
  }
  return finish(prices, toMs(doc?.timestamp, now), "metalpriceapi");
}

export async function goldapiIo(f: Fetcher, key: string, now = Date.now()): Promise<MetalsData> {
  const codes = ["XAU", "XAG", "XPT", "XPD"] as const;
  const docs = await settledValues(
    codes.map((c) => getJson(f, `https://www.goldapi.io/api/${c}/USD`, { "x-access-token": key })),
  );
  const prices: MetalPrices = {};
  let at = 0;
  codes.forEach((code, i) => {
    const d = rec(docs[i]);
    const p = pos(d?.price);
    if (p === undefined) return;
    prices[code] = p;
    at = Math.max(at, toMs(d?.timestamp, now));
  });
  return finish(prices, at || now, "goldapi-io");
}

/** Keyless backup: daily rates, metals are quoted as ounces per USD. */
export async function fawazMetals(f: Fetcher, now = Date.now()): Promise<MetalsData> {
  const doc = rec(await getJson(f, "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json"));
  const usd = rec(doc?.usd);
  const prices: MetalPrices = {};
  for (const code of ["XAU", "XAG", "XPT", "XPD"] as const) {
    const perUsd = pos(usd?.[code.toLowerCase()]);
    if (perUsd !== undefined) prices[code] = 1 / perUsd;
  }
  const day = typeof doc?.date === "string" ? Date.parse(doc.date) : Number.NaN;
  return finish(prices, Number.isNaN(day) ? now : day, "fawaz");
}
