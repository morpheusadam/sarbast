import { describe, expect, it } from "vitest";
import { rateAge, staleMsFromDays, isStaleMarketRate, MARKET_RATE_MAX_AGE_MS } from "./fx";
import { defaultLiveRates, setLiveRateSource, catalogEntry, type LiveRateItem } from "./home/live-rates";

describe("rate preferences (G-A28)", () => {
  it("stale days become milliseconds, junk falls back to 24 h", () => {
    expect(staleMsFromDays(2)).toBe(2 * 24 * 3600 * 1000);
    expect(staleMsFromDays(0)).toBe(MARKET_RATE_MAX_AGE_MS);
    expect(staleMsFromDays(Number.NaN)).toBe(MARKET_RATE_MAX_AGE_MS);
  });
  it("a longer limit keeps a 2-day-old rate fresh", () => {
    const now = Date.parse("2026-12-24T12:00:00Z");
    const at = "2026-12-22T12:00:00Z";
    expect(isStaleMarketRate(at, now)).toBe(true);
    expect(isStaleMarketRate(at, now, staleMsFromDays(3))).toBe(false);
  });
});

describe("rate age (G-A42)", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  it("reports minutes, hours and days", () => {
    expect(rateAge("2026-12-24T11:45:00Z", now)).toEqual({ unit: "min", n: 15 });
    expect(rateAge("2026-12-24T09:00:00Z", now)).toEqual({ unit: "hour", n: 3 });
    expect(rateAge("2026-12-21T12:00:00Z", now)).toEqual({ unit: "day", n: 3 });
  });
  it("is null without a usable time", () => {
    expect(rateAge("", now)).toBeNull();
  });
});

describe("live-rate rows (G-A39, G-A40)", () => {
  it("the default list is the company's units, not the whole catalog", () => {
    const d = defaultLiveRates({ currency: "IQD", second_currency: "USD" });
    expect(d.filter((i) => i.kind === "fiat").map((i) => i.code)).toEqual(["IQD", "USD", "EUR"]);
    expect(d.length).toBeLessThan(15);
    expect(catalogEntry("fiat", "IQD")).toBeDefined();
  });
  it("sets and clears the per-row source and keeps decimals", () => {
    const items: LiveRateItem[] = [
      { code: "USD", kind: "fiat", decimals: 3 },
      { code: "EUR", kind: "fiat" },
    ];
    const a = setLiveRateSource(items, "fiat", "USD", "iran_market");
    expect(a[0]).toEqual({ code: "USD", kind: "fiat", source: "iran_market", decimals: 3 });
    expect(a[1]).toEqual(items[1]);
    expect(setLiveRateSource(a, "fiat", "USD", undefined)[0]).toEqual({ code: "USD", kind: "fiat", decimals: 3 });
  });
});
