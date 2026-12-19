import { describe, expect, it } from "vitest";
import { baseEquivalent, parseRate, recentFirst } from "./fx-math";

describe("fx helpers", () => {
  it("parses a positive rate only", () => {
    expect(parseRate("3.6725")).toEqual({ digits: 36725n, frac: 4 });
    expect(parseRate("0")).toBeNull();
    expect(parseRate("abc")).toBeNull();
    expect(parseRate("3,5")).toEqual({ digits: 35n, frac: 1 });
  });

  it("converts to base minor units, half away from zero", () => {
    // 100.00 AED at 356.7 IQD = 35670 IQD (IQD has no minor digits)
    expect(baseEquivalent(10000n, "AED", "356.7", "IQD")).toBe(35670n);
    // 1.00 USD at 1310 toman-per-unit style whole rate stays exact
    expect(baseEquivalent(100n, "USD", "1310", "IQD")).toBe(1310n);
    expect(baseEquivalent(1n, "AED", "50", "IQD")).toBe(1n); // 0.5 rounds up
    expect(baseEquivalent(-1n, "AED", "50", "IQD")).toBe(-1n);
    expect(baseEquivalent(100n, "AED", "0", "IQD")).toBeNull();
  });

  it("puts recent currencies first without inventing codes", () => {
    expect(recentFirst(["IQD", "AED", "TRY"], ["TRY", "XXX", "AED"])).toEqual(["TRY", "AED", "IQD"]);
  });
});
