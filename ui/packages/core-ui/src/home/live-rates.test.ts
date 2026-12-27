import { describe, expect, it } from "vitest";
import { CURRENCY_SETS } from "./currency-data";
import {
  addLiveRate,
  defaultLiveRates,
  LIVE_RATE_CATALOG,
  liveRateFiatCodes,
  metalOrder,
  moveLiveRate,
  parseLiveRates,
  removeLiveRate,
  resolveCurrencySet,
  searchCatalog,
  serializeLiveRates,
  setLiveRateDecimals,
} from "./live-rates";

describe("live-rate list", () => {
  it("starts from the country profile, not the whole catalogue", () => {
    const d = defaultLiveRates({ currency: "IQD", second_currency: "USD" });
    expect(d.filter((i) => i.kind === "fiat").map((i) => i.code)).toEqual(["IQD", "USD", "EUR"]);
    expect(d.filter((i) => i.kind === "fiat").length).toBeLessThan(CURRENCY_SETS.fiat.length + 1);
    expect(metalOrder(d)).toEqual(["gold18", "gold24", "silver"]);
    expect(
      defaultLiveRates()
        .filter((i) => i.kind === "fiat")
        .map((i) => i.code),
    ).toEqual(["USD", "EUR"]);
    expect(
      parseLiveRates("", { currency: "TRY" })
        .map((i) => i.code)
        .slice(0, 3),
    ).toEqual(["TRY", "USD", "EUR"]);
  });

  it("round-trips and drops unknown, duplicate and malformed rows", () => {
    const items = [
      { code: "GBP", kind: "fiat" as const, decimals: 3 },
      { code: "BTC", kind: "crypto" as const },
    ];
    expect(parseLiveRates(serializeLiveRates(items))).toEqual(items);
    const raw = JSON.stringify([
      { code: "ZZZ", kind: "fiat" },
      { code: "USD", kind: "fiat" },
      { code: "USD", kind: "fiat" },
      7,
      { code: "USD", kind: "bad" },
    ]);
    expect(parseLiveRates(raw)).toEqual([{ code: "USD", kind: "fiat" }]);
    expect(parseLiveRates("")).toEqual(defaultLiveRates());
    expect(parseLiveRates("{not json")).toEqual(defaultLiveRates());
  });

  it("adds without duplicates, removes and reorders", () => {
    let l = addLiveRate([], { kind: "fiat", code: "USD" });
    l = addLiveRate(l, { kind: "fiat", code: "USD" });
    l = addLiveRate(l, { kind: "fiat", code: "EUR" });
    l = addLiveRate(l, { kind: "metal", code: "silver" });
    l = addLiveRate(l, { kind: "fiat", code: "NOPE" });
    expect(l.map((i) => i.code)).toEqual(["USD", "EUR", "silver"]);
    expect(moveLiveRate(l, 2, 0).map((i) => i.code)).toEqual(["silver", "USD", "EUR"]);
    expect(moveLiveRate(l, 0, 9)).toEqual(l);
    expect(removeLiveRate(l, "fiat", "EUR").map((i) => i.code)).toEqual(["USD", "silver"]);
  });

  it("searches by code and by resolved name", () => {
    const name = (e: { code: string }) => (e.code === "AED" ? "dirham" : e.code);
    expect(searchCatalog("dir", name).map((e) => e.code)).toEqual(["AED"]);
    expect(searchCatalog("btc", name).map((e) => e.code)).toEqual(["BTC"]);
    expect(searchCatalog("", name)).toHaveLength(LIVE_RATE_CATALOG.length);
  });

  it("resolves widget rows in list order, with decimals, and falls back when empty", () => {
    const rows = resolveCurrencySet("fiat", [
      { code: "EUR", kind: "fiat", decimals: 1 },
      { code: "USD", kind: "fiat" },
      { code: "BTC", kind: "crypto" },
    ]);
    expect(rows.map((r) => r.symbol)).toEqual(["EUR", "USD"]);
    expect(rows[0]!.decimals).toBe(1);
    expect(resolveCurrencySet("crypto", [{ code: "USD", kind: "fiat" }])).toHaveLength(CURRENCY_SETS.crypto.length);
    expect(metalOrder([{ code: "USD", kind: "fiat" }])).toBeNull();
    expect(
      liveRateFiatCodes([
        { code: "USD", kind: "fiat" },
        { code: "BTC", kind: "crypto" },
      ]),
    ).toEqual(["USD"]);
    expect(setLiveRateDecimals([{ code: "USD", kind: "fiat", decimals: 2 }], "fiat", "USD", undefined)).toEqual([
      { code: "USD", kind: "fiat" },
    ]);
  });
});
