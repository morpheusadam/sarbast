import { beforeEach, describe, expect, it } from "vitest";
import { fetchCrypto, fetchFx, fetchMetals } from "./chain";
import { goldUnitPrice, ounceToGram } from "./derive";
import { binance, coingecko } from "./providers/crypto";
import { applyManual, exchangerateApi, fawazFx, navasanIrr, openErApi } from "./providers/fx";
import type { Fetcher } from "./providers/http";
import { fawazMetals, goldApi, goldapiIo, metalpriceapi, metalsDev } from "./providers/metals";
import { DEFAULT_MARKET_SETTINGS, type MarketSettings } from "./types";

type Routes = Record<string, unknown>;

/** Fake network: the first route whose key is contained in the URL answers, anything else is a 500. */
function fake(routes: Routes): { f: Fetcher; urls: string[] } {
  const urls: string[] = [];
  const f: Fetcher = (url) => {
    urls.push(url);
    const hit = Object.keys(routes).find((k) => url.includes(k));
    return Promise.resolve(
      hit === undefined
        ? new Response("fail", { status: 500 })
        : new Response(JSON.stringify(routes[hit]), { status: 200 }),
    );
  };
  return { f, urls };
}

const settings = (patch: Partial<MarketSettings>): MarketSettings => ({ ...DEFAULT_MARKET_SETTINGS, ...patch });
const T0 = Date.UTC(2026, 11, 23, 12);

beforeEach(() => localStorage.clear());

describe("metals adapters", () => {
  it("gold-api reads price per metal", async () => {
    const { f } = fake({
      "/XAU": { price: 4000, updatedAt: "2026-12-23T13:00:00Z" },
      "/XAG": { price: 50 },
      "/HG": { price: 5 },
    });
    const d = await goldApi(f, T0);
    expect(d.prices).toMatchObject({ XAU: 4000, XAG: 50, HG: 5 });
    expect(d.source).toBe("gold-api");
    expect(d.updatedAt).toBe(Date.parse("2026-12-23T13:00:00Z"));
  });

  it("gold-api fails without gold", async () => {
    const { f } = fake({ "/XAG": { price: 50 } });
    await expect(goldApi(f, T0)).rejects.toThrow();
  });

  it("metals.dev maps metals and converts copper to pounds", async () => {
    const { f, urls } = fake({
      "api.metals.dev": { metals: { gold: 4000, silver: 50, platinum: 1500, palladium: 1200, copper: 300 } },
    });
    const d = await metalsDev(f, "K1", T0);
    expect(urls[0]).toContain("api_key=K1");
    expect(d.prices.XAU).toBe(4000);
    expect(d.prices.HG).toBeCloseTo(300 * 14.583333, 1);
  });

  it("metalpriceapi inverts ounces-per-USD and prefers USDXAU", async () => {
    const { f } = fake({ "metalpriceapi.com": { rates: { XAU: 0.00025, USDXAG: 50, XAG: 0.5 } } });
    const d = await metalpriceapi(f, "K", T0);
    expect(d.prices.XAU).toBeCloseTo(4000);
    expect(d.prices.XAG).toBe(50);
  });

  it("goldapi.io sends the token header", async () => {
    let header: unknown;
    const f: Fetcher = (_u, init) => {
      header = (init?.headers as Record<string, string> | undefined)?.["x-access-token"];
      return Promise.resolve(new Response(JSON.stringify({ price: 4001 })));
    };
    const d = await goldapiIo(f, "TOKEN", T0);
    expect(header).toBe("TOKEN");
    expect(d.prices.XAU).toBe(4001);
  });

  it("fawaz metals inverts ounces per USD", async () => {
    const { f } = fake({ "usd.min.json": { date: "2026-12-23", usd: { xau: 0.00025, xag: 0.02 } } });
    const d = await fawazMetals(f, T0);
    expect(d.prices.XAU).toBeCloseTo(4000);
    expect(d.prices.XAG).toBeCloseTo(50);
  });
});

describe("fx adapters", () => {
  it("open.er-api returns uppercase codes", async () => {
    const { f } = fake({ "open.er-api.com": { result: "success", rates: { EUR: 0.9, IQD: 1310, IRR: 1050000 } } });
    const d = await openErApi(f, T0);
    expect(d.rates).toMatchObject({ EUR: 0.9, IQD: 1310 });
    expect(d.source).toBe("open-er-api");
  });

  it("open.er-api rejects an error result", async () => {
    const { f } = fake({ "open.er-api.com": { result: "error" } });
    await expect(openErApi(f, T0)).rejects.toThrow();
  });

  it("fawaz maps lowercase codes", async () => {
    const { f } = fake({ "usd.min.json": { date: "2026-12-23", usd: { eur: 0.9, try: 42 } } });
    const d = await fawazFx(f, T0);
    expect(d.rates).toMatchObject({ EUR: 0.9, TRY: 42 });
  });

  it("exchangerate-api reads conversion_rates with the key in the path", async () => {
    const { f, urls } = fake({ "v6.exchangerate-api.com": { result: "success", conversion_rates: { EUR: 0.91 } } });
    const d = await exchangerateApi(f, "ABC", T0);
    expect(urls[0]).toContain("/v6/ABC/latest/USD");
    expect(d.rates.EUR).toBe(0.91);
  });

  it("navasan gives IRR as toman times ten", async () => {
    const { f } = fake({ "navasan.tech": { usd_sell: { value: "100000" } } });
    const d = await navasanIrr(f, "K", T0);
    expect(d.rates.IRR).toBe(1_000_000);
  });
});

describe("crypto adapters", () => {
  it("binance reads 24h tickers and derives USDT from USDC", async () => {
    const tick = (symbol: string, lastPrice: string, pct: string) => ({
      symbol,
      lastPrice,
      priceChangePercent: pct,
    });
    const { f } = fake({
      "ticker/24hr": [
        tick("BTCUSDT", "100000", "2"),
        tick("ETHUSDT", "4000", "-1"),
        tick("BNBUSDT", "700", "0.5"),
        tick("SOLUSDT", "200", "3"),
        tick("USDCUSDT", "1.0005", "0.01"),
      ],
    });
    const d = await binance(f, T0);
    expect(d.quotes.BTC).toMatchObject({ price: 100000, changePct: 2 });
    expect(d.quotes.USDT?.price).toBeCloseTo(1 / 1.0005);
    expect(d.source).toBe("binance");
  });

  it("coingecko sends the demo key header when set", async () => {
    let header: unknown;
    const f: Fetcher = (url, init) => {
      header = (init?.headers as Record<string, string> | undefined)?.["x-cg-demo-api-key"];
      const body = url.includes("simple/price")
        ? { bitcoin: { usd: 100000, usd_24h_change: 1.5 }, ethereum: { usd: 4000, usd_24h_change: 1 } }
        : { prices: [] };
      return Promise.resolve(new Response(JSON.stringify(body)));
    };
    const d = await coingecko(f, "DEMO", T0);
    expect(header).toBe("DEMO");
    expect(d.quotes.BTC?.price).toBe(100000);
  });
});

describe("fallback chain", () => {
  const goldOk = { "api.gold-api.com/price/XAU": { price: 4000 } };
  const fawazOk = { "usd.min.json": { date: "2026-12-23", usd: { xau: 0.00025, eur: 0.9 } } };

  it("keyed provider without a key uses the keyless default", async () => {
    const { f, urls } = fake(goldOk);
    const d = await fetchMetals(settings({ metals: "metals-dev" }), f);
    expect(d.source).toBe("gold-api");
    expect(urls.some((u) => u.includes("metals.dev"))).toBe(false);
  });

  it("keyed provider with a key is used first", async () => {
    const { f } = fake({ "api.metals.dev": { metals: { gold: 4100 } } });
    const d = await fetchMetals(settings({ metals: "metals-dev", keys: { "metals-dev": "K" } }), f);
    expect(d.source).toBe("metals-dev");
  });

  it("a failing keyed provider falls back to gold-api, then fawaz", async () => {
    const a = await fetchMetals(settings({ metals: "metals-dev", keys: { "metals-dev": "K" } }), fake(goldOk).f);
    expect(a.source).toBe("gold-api");
    const b = await fetchMetals(settings({}), fake(fawazOk).f);
    expect(b.source).toBe("fawaz");
    expect(b.prices.XAU).toBeCloseTo(4000);
  });

  it("fx falls back from open-er-api to fawaz", async () => {
    const d = await fetchFx(settings({}), fake(fawazOk).f);
    expect(d.source).toBe("fawaz");
  });

  it("navasan merges the free-market IRR into the keyless base", async () => {
    const { f } = fake({
      "open.er-api.com": { result: "success", rates: { EUR: 0.9, IRR: 1050000 } },
      "navasan.tech": { usd_sell: { value: 100000 } },
    });
    const d = await fetchFx(settings({ fx: "navasan", keys: { navasan: "K" } }), f);
    expect(d.rates.IRR).toBe(1_000_000);
    expect(d.rates.EUR).toBe(0.9);
    expect(d.source).toBe("open-er-api+navasan");
  });

  it("everything failing rejects", async () => {
    await expect(fetchMetals(settings({}), fake({}).f)).rejects.toThrow();
    await expect(fetchFx(settings({}), fake({}).f)).rejects.toThrow();
    await expect(fetchCrypto(settings({}), fake({}).f)).rejects.toThrow();
  });
});

describe("manual override", () => {
  it("replaces a rate with a positive typed value", () => {
    const r = applyManual({ IQD: 1310, EUR: 0.9 }, { IQD: "1,480" });
    expect(r.rates.IQD).toBe(1480);
    expect(r.rates.EUR).toBe(0.9);
    expect([...r.manual]).toEqual(["IQD"]);
  });

  it("ignores empty, zero and invalid values", () => {
    const r = applyManual({ IQD: 1310 }, { IQD: "", TRY: "0", AED: "abc" });
    expect(r.rates).toEqual({ IQD: 1310 });
    expect(r.manual.size).toBe(0);
  });
});

describe("gold conversion", () => {
  it("converts ounces to grams and karats", () => {
    expect(ounceToGram(31.1035)).toBeCloseTo(1);
    expect(ounceToGram(31.1035, 0.75)).toBeCloseTo(0.75);
    expect(goldUnitPrice(4000, "ounce")).toBe(4000);
    expect(goldUnitPrice(4000, "gram18")).toBeCloseTo((4000 / 31.1035) * 0.75);
  });
});
