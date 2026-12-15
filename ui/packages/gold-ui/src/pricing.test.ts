import { describe, expect, it } from "vitest";
import { type PricingInput, priceOf } from "./pricing";

const base: PricingInput = {
  workWeight: "10",
  stoneWeight: "1",
  baseWage: "1000",
  metalPrice: "5000",
  goldPercent: "100",
  profitTotal: "",
  profitGold: "",
  profitWage: "",
  profitStone: "",
  stonePrice: "",
  platingWage: "",
  ignoreStoneWeight: false,
  roundDigits: 0,
};

/** Tahesab TJ_VORUD price setting: weights, wage, metal price and profit percents give the sale wage. */
describe("priceOf", () => {
  it("takes the stone weight off the work weight", () => {
    const r = priceOf(base);
    expect(r?.netWeight).toBe("9");
    expect(r?.goldValue).toBe("45000");
    expect(r?.wageTotal).toBe("9000");
    expect(r?.saleWage).toBe("9000");
    expect(r?.saleWagePerGram).toBe("1000");
  });
  it("keeps the stone weight when told to ignore it", () => {
    expect(priceOf({ ...base, ignoreStoneWeight: true })?.netWeight).toBe("10");
  });
  it("adds each profit percent to its own part and the total", () => {
    const r = priceOf({ ...base, profitWage: "10", stonePrice: "2000", profitStone: "50", profitTotal: "10" });
    expect(r?.wageTotal).toBe("9900");
    expect(r?.stoneTotal).toBe("3000");
    expect(r?.saleWage).toBe("14190");
  });
  it("adds the plating wage before the wage profit", () => {
    expect(priceOf({ ...base, platingWage: "1000", profitWage: "10" })?.wageTotal).toBe("11000");
  });
  it("rounds the sale wage to a multiple of 1000", () => {
    expect(priceOf({ ...base, baseWage: "1234", roundDigits: 3 })?.saleWage).toBe("11000");
  });
  it("never goes below zero net weight", () => {
    expect(priceOf({ ...base, workWeight: "1", stoneWeight: "2" })?.saleWagePerGram).toBe("0");
  });
  it("returns null while an input is not a number", () => {
    expect(priceOf({ ...base, workWeight: "abc" })).toBeNull();
  });
});
