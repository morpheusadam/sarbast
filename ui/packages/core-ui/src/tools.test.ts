import { describe, expect, it } from "vitest";
import { ean13Check, jalaliMonthCells, parseBarcode, seriesCode, toEan13 } from "./tools";

describe("barcode helpers", () => {
  it("computes the EAN-13 check digit", () => {
    expect(ean13Check("400638133393")).toBe(1);
    expect(toEan13("400638133393")).toBe("4006381333931");
    expect(toEan13("4006381333931")).toBe("4006381333931");
    expect(toEan13("4006381333930")).toBeNull();
    expect(toEan13("12")).toBeNull();
  });
  it("reads scanned codes", () => {
    expect(parseBarcode("4006381333931")).toMatchObject({ kind: "ean13", valid: true });
    expect(parseBarcode("4006381333932")).toMatchObject({ kind: "ean13", valid: false });
    expect(parseBarcode("96385074")).toMatchObject({ kind: "ean8", valid: true });
    expect(parseBarcode("ABC-1")).toMatchObject({ kind: "text", valid: true });
  });
  it("builds a numbered series", () => {
    expect(seriesCode("SB", 7, 4)).toBe("SB0007");
  });
});

describe("calendar month", () => {
  it("lists a Jalali month with Gregorian days", () => {
    const { cells, offset } = jalaliMonthCells(1405, 1);
    expect(cells.length).toBe(31);
    expect(cells[0]?.iso).toBe("2026-03-21");
    expect(offset).toBe(0);
    expect(cells[0]?.gregorianDay).toBe(21);
  });
});
