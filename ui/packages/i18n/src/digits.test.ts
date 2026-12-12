import { describe, expect, it } from "vitest";
import { currencyScale, formatDecimalString, formatIsoDate, minorToDecimal, toDigits } from "./digits";

describe("toDigits", () => {
  it("formats Arabic with Arabic-Indic digits on the Gregorian calendar", () => {
    expect(toDigits("2026", "ar", "native")).toBe("٢٠٢٦");
  });

  it("uses Persian digits for fa and Arabic-Indic digits for ckb", () => {
    expect(toDigits("2026", "fa", "native")).toBe("۲۰۲۶");
    expect(toDigits("2026", "ckb", "native")).toBe("٢٠٢٦");
  });
  it("keeps Latin digits when asked, and always for en", () => {
    expect(toDigits("2026", "fa", "latn")).toBe("2026");
    expect(toDigits("2026", "en", "native")).toBe("2026");
  });
});

describe("formatDecimalString", () => {
  it("groups big integers exactly, without floating point", () => {
    expect(formatDecimalString("12345678901234567890", "en", "latn")).toBe("12,345,678,901,234,567,890");
  });
  it("uses Persian separators and digits for fa", () => {
    expect(formatDecimalString("1250000.5", "fa", "native")).toBe("۱٬۲۵۰٬۰۰۰٫۵");
  });
  it("uses a real minus sign", () => {
    expect(formatDecimalString("-1000", "en", "latn")).toBe("−1,000");
  });
  it("leaves unknown input unchanged", () => {
    expect(formatDecimalString("abc", "fa", "native")).toBe("abc");
  });
});

describe("formatIsoDate", () => {
  it("shows Turkish month names and Turkish separators", () => {
    expect(formatIsoDate("2026-12-02", "tr", "native")).toBe("2 Aralık 2026");
    expect(formatDecimalString("1250000.5", "tr", "native")).toBe("1.250.000,5");
    expect(formatDecimalString("1250000.5", "tr", "latn")).toBe("1.250.000,5");
  });
  it("shows French month names and French separators", () => {
    expect(formatIsoDate("2026-12-02", "fr", "native")).toBe("2 décembre 2026");
    expect(formatDecimalString("1250000.5", "fr", "native")).toBe("1 250 000,5");
  });
  it("shows the Solar Hijri calendar in Persian digits for fa", () => {
    expect(formatIsoDate("2026-12-02", "fa", "native")).toBe("۱۱ آذر ۱۴۰۵");
  });
  it("shows the Hijri lunar calendar when chosen", () => {
    expect(formatIsoDate("2026-12-02", "en", "latn", "long", "hijri")).toMatch(/1448/);
    expect(formatIsoDate("2026-12-02", "fa", "latn", "long", "hijri")).toMatch(/1448/);
  });
  it("shows the Gregorian calendar for en", () => {
    expect(formatIsoDate("2026-12-02", "en", "native")).toBe("2 December 2026");
    expect(formatIsoDate("2026-12-02", "fa", "latn", "long", "gregorian")).toMatch(/2026/);
    expect(formatIsoDate("2026-12-02", "fa", "latn", "long", "local")).toMatch(/1405/);
  });
});

describe("money minor units", () => {
  it("treats IQD as whole dinars and USD as cents", () => {
    expect(currencyScale("IQD")).toBe(0);
    expect(currencyScale("USD")).toBe(2);
  });
  it("formats IQD amounts with the Arabic thousands separator U+066C in fa", () => {
    const text = formatDecimalString(minorToDecimal("98500000", "IQD"), "fa", "native");
    expect(text).toBe("۹۸٬۵۰۰٬۰۰۰");
  });
  it("keeps cents exact for USD", () => {
    expect(formatDecimalString(minorToDecimal("-123456", "USD"), "en", "latn")).toBe("−1,234.56");
  });
});
