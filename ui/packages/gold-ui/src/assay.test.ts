import { describe, expect, it } from "vitest";
import { assayExact, assayOf, assayWeight } from "./lib";

describe("assay conversion (exam rows 10, 21, 55)", () => {
  it("labels a karat with its assay", () => {
    expect(assayOf(18)).toBe(750);
    expect(assayOf(21)).toBe(875);
    expect(assayOf(24)).toBe(1000);
  });
  it("converts a weight at an assay to the same weight of a karat", () => {
    // 148 g at 740 is 146.0 g of 750 (18k)
    expect(assayWeight("150", "740", 18)).toBe("148.000");
    // scrap at 705
    expect(assayWeight("10", "705", 18)).toBe("9.400");
  });
  it("refuses an empty or impossible assay", () => {
    expect(assayWeight("10", "", 18)).toBeNull();
    expect(assayWeight("10", "0", 18)).toBeNull();
    expect(assayWeight("10", "1200", 18)).toBeNull();
    expect(assayWeight("10", "abc", 18)).toBeNull();
  });
});

describe("assayExact (A2-GOLD-10)", () => {
  it("keeps the one decimal the server stores", () => {
    expect(assayExact(22)).toBe("916.7");
    expect(assayExact(18)).toBe("750");
    expect(assayExact(24)).toBe("1000");
    expect(assayExact(21)).toBe("875");
  });
  it("converts at the exact assay of the karat", () => {
    expect(assayWeight("100", "916.7", 22)).toBe("100.000");
  });
});
