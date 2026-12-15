import type { GoldTag, KaratRate } from "@sarbast/client-gold";
import { describe, expect, it } from "vitest";
import { PRICE_DEFAULTS, type PriceOptions, priceOf } from "./price-options";

const rates = [{ karat: 21, sell: { minor: "100000", currency: "IQD" } }] as unknown as KaratRate[];
const piece = (extra: Record<string, unknown> = {}) =>
  ({
    id: "t",
    tag: "T-1",
    karat: 21,
    weight: "10.000",
    wage_mode: "fixed",
    wage: { minor: "50000", currency: "IQD" },
    stone: { minor: "0", currency: "IQD" },
    ...extra,
  }) as unknown as GoldTag;
const opts = (o: Partial<PriceOptions> = {}): PriceOptions => ({ ...PRICE_DEFAULTS, ...o });

/** Tahesab TBARCODE_PRICE "تنظيمات بيشتر". */
describe("priceOf", () => {
  it("is metal plus wage by default", () => {
    const p = priceOf(piece(), rates, opts());
    expect(p.metal).toBe("1000000");
    expect(p.total).toBe("1050000");
  });
  it("adds profit and VAT on wage and profit only unless asked", () => {
    const p = priceOf(piece(), rates, opts({ profitPlainPct: "10", vatPct: "5", round: false }));
    // profit 10% of 1,050,000 = 105,000; VAT 5% of (wage 50,000 + profit 105,000) = 7,750
    expect(p.profit).toBe("105000");
    expect(p.vat).toBe("7750");
    expect(p.total).toBe("1162750");
    expect(
      priceOf(piece(), rates, opts({ profitPlainPct: "10", vatPct: "5", vatOnGold: true, round: false })).vat,
    ).toBe("57750");
  });
  it("rounds down to thousands", () => {
    expect(priceOf(piece({ weight: "10.007" }), rates, opts()).total).toBe("1050000");
  });
  it("prices the metal on the base weight, and only wage and profit when asked", () => {
    expect(priceOf(piece({ base_weight: "5.000" }), rates, opts({ baseWeight: true })).metal).toBe("500000");
    const wageOnly = priceOf(piece(), rates, opts({ wageOnly: true, profitPlainPct: "10", round: false }));
    expect(wageOnly.total).toBe("55000");
  });
  it("applies the wage discount and the factor", () => {
    expect(priceOf(piece(), rates, opts({ wageDiscountPct: "10", round: false })).wage).toBe("45000");
    expect(priceOf(piece(), rates, opts({ factor: "2" })).total).toBe("2100000");
  });
  it("adds the gold percentage of the weight when switched on", () => {
    const p = priceOf(piece({ gold_pct_sale: "2" }), rates, opts({ goldPct: true, round: false }));
    expect(p.goldPct).toBe("20000");
  });
  it("uses the price printed on the tag as it is", () => {
    const p = priceOf(piece({ printed_price: { minor: "777000", currency: "IQD" } }), rates, opts({ factor: "2" }));
    expect(p).toMatchObject({ total: "777000", printed: true });
  });
});
