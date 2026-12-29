import { describe, expect, it } from "vitest";
import { priceWarnings } from "./shop-invoice-warnings";

describe("priceWarnings", () => {
  const usual = 10_000n;
  it("says nothing about an ordinary price", () => {
    expect(priceWarnings({ price: 11_000n, usual, cost: 8_000n })).toEqual([]);
    expect(priceWarnings({ price: 0n, usual, cost: 8_000n })).toEqual([]);
    expect(priceWarnings({ price: 5_000n, usual: null, cost: null })).toEqual([]);
  });
  it("sees a price below cost", () => {
    expect(priceWarnings({ price: 7_000n, usual, cost: 8_000n })).toEqual(["below_cost"]);
  });
  it("sees a zero too many or too few", () => {
    expect(priceWarnings({ price: 100_000n, usual, cost: null })).toEqual(["zero"]);
    expect(priceWarnings({ price: 1_100n, usual, cost: 8_000n })).toEqual(["below_cost", "zero"]);
  });
  it("sees a price far from the usual one", () => {
    expect(priceWarnings({ price: 40_000n, usual, cost: null })).toEqual(["far"]);
    expect(priceWarnings({ price: 3_000n, usual, cost: null })).toEqual(["far"]);
  });
});
