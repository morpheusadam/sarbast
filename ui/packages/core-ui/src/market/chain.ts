import { type CryptoData, binance, coingecko } from "./providers/crypto";
import { type FxData, exchangerateApi, fawazFx, navasanIrr, openErApi } from "./providers/fx";
import { type Fetcher, marketFetch } from "./providers/http";
import { type MetalsData, fawazMetals, goldApi, goldapiIo, metalpriceapi, metalsDev } from "./providers/metals";
import { KEY_REQUIRED, type MarketSettings } from "./types";

/** Try each job in order; the first that resolves wins, otherwise the last error is thrown. */
export async function firstOf<T>(jobs: ReadonlyArray<() => Promise<T>>): Promise<T> {
  let last: unknown = new Error("no provider");
  for (const job of jobs) {
    try {
      return await job();
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** The chosen provider, or the keyless default when it needs a key that is not set. */
function effective<P extends string>(chosen: P, fallback: P, settings: MarketSettings): { id: P; key: string } {
  const key = (settings.keys[chosen as keyof MarketSettings["keys"]] ?? "").trim();
  return KEY_REQUIRED.has(chosen) && !key ? { id: fallback, key: "" } : { id: chosen, key };
}

export function fetchMetals(settings: MarketSettings, f: Fetcher = marketFetch()): Promise<MetalsData> {
  const { id, key } = effective(settings.metals, "gold-api", settings);
  const jobs: Array<() => Promise<MetalsData>> = [];
  if (id === "metals-dev") jobs.push(() => metalsDev(f, key));
  if (id === "metalpriceapi") jobs.push(() => metalpriceapi(f, key));
  if (id === "goldapi-io") jobs.push(() => goldapiIo(f, key));
  jobs.push(
    () => goldApi(f),
    () => fawazMetals(f),
  );
  return firstOf(jobs);
}

export async function fetchFx(settings: MarketSettings, f: Fetcher = marketFetch()): Promise<FxData> {
  const { id, key } = effective(settings.fx, "open-er-api", settings);
  const jobs: Array<() => Promise<FxData>> = [];
  if (id === "exchangerate-api") jobs.push(() => exchangerateApi(f, key));
  if (id === "fawaz") jobs.push(() => fawazFx(f));
  jobs.push(
    () => openErApi(f),
    () => fawazFx(f),
  );
  const base = await firstOf(id === "navasan" ? jobs.slice(-2) : jobs);
  if (id !== "navasan") return base;
  try {
    const irr = await navasanIrr(f, key);
    return { ...base, rates: { ...base.rates, ...irr.rates }, source: `${base.source}+navasan` };
  } catch {
    return base;
  }
}

export function fetchCrypto(settings: MarketSettings, f: Fetcher = marketFetch()): Promise<CryptoData> {
  const key = (settings.keys.coingecko ?? "").trim() || undefined;
  const gecko = () => coingecko(f, key);
  const bin = () => binance(f);
  return firstOf(settings.crypto === "coingecko" ? [gecko, bin] : [bin, gecko]);
}
