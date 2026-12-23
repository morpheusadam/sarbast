/**
 * Live market prices for the home dashboard: which provider feeds each kind of price,
 * and the user's own API keys for providers that need sign-up (free or paid plans).
 * The keyless providers are the defaults, so prices work with no setup at all.
 */

/** Gold, silver, platinum, palladium and copper spot prices. */
export type MetalsProvider = "gold-api" | "metals-dev" | "metalpriceapi" | "goldapi-io";
/** Fiat exchange rates (USD, EUR, IQD, TRY, AED, IRR). */
export type FxProvider = "open-er-api" | "fawaz" | "exchangerate-api" | "navasan";
/** Crypto prices (BTC, ETH, USDT, BNB, SOL). */
export type CryptoProvider = "binance" | "coingecko";

export interface MarketSettings {
  metals: MetalsProvider;
  fx: FxProvider;
  crypto: CryptoProvider;
  /** API key per provider id; empty or missing = not set. */
  keys: Partial<Record<MetalsProvider | FxProvider | CryptoProvider, string>>;
  /**
   * Market (street) rates the user types in by hand, per currency code, in units per 1 USD
   * (e.g. Baghdad or Erbil IQD market rate). They override the provider's official rate.
   */
  manual: Partial<Record<string, string>>;
  /** Seconds between refreshes; 0 = only on open. */
  refreshSeconds: number;
}

export const DEFAULT_MARKET_SETTINGS: MarketSettings = {
  metals: "gold-api",
  fx: "open-er-api",
  crypto: "binance",
  keys: {},
  manual: {},
  refreshSeconds: 60,
};

/** Providers that cannot work without the user's API key. */
export const KEY_REQUIRED: ReadonlySet<string> = new Set([
  "metals-dev",
  "metalpriceapi",
  "goldapi-io",
  "exchangerate-api",
  "navasan",
]);
