import { translate } from "@sarbast/i18n";
import { describe, expect, it } from "vitest";
import { equivRef } from "./counter-math";

const KEYS = [
  "gold.box.metal",
  "gold.box.gold_profit",
  "gold.box.total",
  "gold.box.no_rate",
  "gold.counter.rate",
  "gold.counter.equiv",
  "gold.fixing.description",
  "gold.fixing.grams_21",
  "gold.fixing.rate_hint",
  "gold.rates.mithqal",
  "gold.rates.sell_21",
  "gold.rates.buy_21",
  "gold.rates.trend",
  "gold.report.desc.rate_history",
  "gold.report.desc.unfixed",
  "gold.wholesale.gold_in_hint",
  "gold.wholesale.gold_out_hint",
  "gold.widget.rate",
  "gold.voucher.metal",
  "gold.opening.total",
  "gold.party.limit",
  "gold.workshop.metal",
  "gold.statement.weight",
  "gold.statement.balance",
  "gold.box.bulk",
  "gold.party.opening_grams",
  "gold.voucher.karat_stock_loose",
] as const;

describe("reference karat in the UI (exam row 42)", () => {
  it("counts a weight in grams of the reference karat", () => {
    expect(equivRef("63.6", 18, 21)).toBe("54.514");
    expect(equivRef("63.6", 18, 18)).toBe("63.600");
    expect(equivRef("10", 21)).toBe("10.000");
    expect(equivRef("10", 24, 18)).toBe("13.333");
  });
  it("prints the configured karat, never a fixed 21", () => {
    for (const key of KEYS) {
      const text = translate(key, "en", { karat: "18", grams: "1", rate: "1" });
      expect(text, key).toContain("18");
      expect(text, key).not.toMatch(/(^|[^0-9])21([^0-9]|$)/);
    }
  });
});
