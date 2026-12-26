import { describe, expect, it } from "vitest";
import { groupInteger, liveNumber, normalizePersianText, parseAyar, parseDateTyped, parseNumber } from "./input-parse";

describe("parseNumber", () => {
  it.each([
    ["1234.5", "1234.5"],
    ["۱٬۲۳۴٫۵", "1234.5"],
    ["١٢٣٤", "1234"],
    ["1,234,567", "1234567"],
    ["10/2", "10.2"],
    [".5", "0.5"],
    ["007", "7"],
    ["12 گرم", "12"],
    ["1 500 000 تومان", "1500000"],
    ["", ""],
  ])("%s -> %s", (text, want) => {
    const r = parseNumber(text);
    expect(r.ok).toBe(true);
    expect(r.value).toBe(want);
  });
  it("brackets are negative only when signed", () => {
    expect(parseNumber("(500)", { signed: true }).value).toBe("-500");
    expect(parseNumber("(500)").ok).toBe(false);
    expect(parseNumber("-5").ok).toBe(false);
    expect(parseNumber("-5", { signed: true }).value).toBe("-5");
  });
  it("reports the stripped unit", () => {
    expect(parseNumber("5 گرم").unit).toBe("گرم");
  });
  it("Turkish decimal mark", () => {
    expect(parseNumber("1.234,5", { decimalMark: "," }).value).toBe("1234.5");
  });
  it("rejects letters", () => {
    expect(parseNumber("12ab").ok).toBe(false);
  });
});

describe("liveNumber", () => {
  it("groups only the integer part and keeps typing state", () => {
    expect(liveNumber("1234567").shown).toBe("1,234,567");
    expect(liveNumber("4.250").shown).toBe("4.250");
    expect(liveNumber("1234.").shown).toBe("1,234.");
    expect(liveNumber("۱۲۳۴").plain).toBe("1234");
    expect(liveNumber("-12", { signed: true }).plain).toBe("-12");
  });
  it("groupInteger leaves short numbers alone", () => {
    expect(groupInteger("999")).toBe("999");
    expect(groupInteger("-1000")).toBe("-1,000");
  });
});

describe("parseAyar", () => {
  it.each([
    ["18", "18"],
    ["۷۵۰", "750"],
    ["18k", "18"],
    ["18 عیار", "18"],
    ["24", "24"],
  ])("%s", (t, want) => expect(parseAyar(t)).toBe(want));
  it("validates against the allowed set", () => {
    expect(parseAyar("21", ["18", "750"])).toBeNull();
    expect(parseAyar("abc")).toBeNull();
  });
});

describe("parseNormalize", () => {
  it("folds Arabic letters", () => expect(normalizePersianText("علي كريم")).toBe("علی کریم"));
});

describe("parseDateTyped (jalali)", () => {
  // 2026-03-21 = 1405/01/01
  const ctx = { calendar: "jalali" as const, todayIso: "2026-12-19", workingIso: "2026-12-19" };
  it("T and today", () => {
    expect(parseDateTyped("t", ctx)).toEqual({ ok: true, iso: "2026-12-19", short: true });
  });
  it("full forms", () => {
    const iso = (t: string) => {
      const r = parseDateTyped(t, ctx);
      return r.ok ? r.iso : null;
    };
    expect(iso("1405/1/1")).toBe("2026-03-21");
    expect(iso("۱۴۰۵۰۱۰۱")).toBe("2026-03-21");
    expect(iso("050101")).toBe("2026-03-21");
    expect(iso("05/1/1")).toBe("2026-03-21");
    expect(iso("1/1")).toBe("2026-03-21");
    expect(iso("1405-01-01")).toBe("2026-03-21");
  });
  it("a bare day uses the working month", () => {
    // 2026-12-19 = 1405/09/28
    const r = parseDateTyped("2", ctx);
    expect(r).toEqual({ ok: true, iso: "2026-11-23", short: true });
  });
  it("+N / -N move the working date by days", () => {
    expect(parseDateTyped("+1", ctx)).toEqual({ ok: true, iso: "2026-12-20", short: true });
    expect(parseDateTyped("-1", ctx)).toEqual({ ok: true, iso: "2026-12-18", short: true });
    expect(parseDateTyped("+12", { ...ctx, workingIso: "2026-12-25" })).toEqual({
      ok: true,
      iso: "2027-01-06",
      short: true,
    });
  });
  it("rejects impossible dates", () => {
    expect(parseDateTyped("1404/12/30", ctx).ok).toBe(false);
    expect(parseDateTyped("1405/13/1", ctx).ok).toBe(false);
    expect(parseDateTyped("2000/1/1", ctx).ok).toBe(false);
    expect(parseDateTyped("abc", ctx).ok).toBe(false);
    expect(parseDateTyped("", ctx)).toEqual({ ok: false, reason: "empty" });
  });
});

describe("parseDateTyped (gregorian, A8-9)", () => {
  const ctx = { calendar: "gregorian" as const, todayIso: "2026-12-19", workingIso: "2025-06-10" };
  const iso = (t: string) => {
    const r = parseDateTyped(t, ctx);
    return r.ok ? r.iso : null;
  };
  it("month/day uses the same year as the bare day", () => {
    expect(iso("2")).toBe("2025-06-02");
    expect(iso("10/2")).toBe("2025-10-02");
  });
  it("does not guess a one-digit year as 200x", () => {
    expect(iso("5/12/26")).toBeNull();
    expect(iso("26/12/5")).toBe("2026-12-05");
    expect(iso("05/12/26")).toBe("2005-12-26");
    expect(iso("2026/12/5")).toBe("2026-12-05");
  });
});

describe("unit words and field units", () => {
  it("refuses 10k instead of silently reading 10", () => {
    expect(parseNumber("10k").ok).toBe(false);
  });
  it("converts a typed toman amount in a rial field exactly", () => {
    const r = parseNumber("5000 تومان", { fieldUnit: "rial" });
    expect(r).toMatchObject({ ok: true, value: "50000", converted: true });
    expect(parseNumber("12.5 toman", { fieldUnit: "rial" }).value).toBe("125");
  });
  it("converts a typed rial amount in a toman field and keeps the remainder", () => {
    expect(parseNumber("5 ریال", { fieldUnit: "toman" }).value).toBe("0.5");
    expect(parseNumber("12340 rial", { fieldUnit: "toman" }).value).toBe("1234");
  });
  it("leaves matching units alone", () => {
    expect(parseNumber("5000 ریال", { fieldUnit: "rial" })).toMatchObject({ value: "5000" });
  });
});
