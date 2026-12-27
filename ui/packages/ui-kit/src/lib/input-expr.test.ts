import { beforeEach, describe, expect, it } from "vitest";
import { setDevicePref, resetDevicePrefCache } from "./device-prefs";
import { evalFormula, shiftDecimal } from "./input-expr";
import { parseNumber } from "./input-parse";
import { fastOptionsFor, getSheetPrefs, SHEET_PREF } from "./sheet-prefs";

const MONEY = { fast: { zeros: true, formula: true } };
const NUMBER = { fast: { zeros: false, formula: true } };

describe("shiftDecimal", () => {
  it.each([
    ["5", 3, "5000"],
    ["2.5", 6, "2500000"],
    ["0.0015", 3, "1.5"],
    ["12.5", 0, "12.5"],
    ["-4", 3, "-4000"],
    ["12500", -3, "12.5"],
    ["5", -1, "0.5"],
    ["-15", -1, "-1.5"],
    ["0", -2, "0"],
    ["-0", 3, "0"],
    ["abc", 2, "abc"],
  ])("%s shifted %i -> %s", (text, places, want) => expect(shiftDecimal(text, places)).toBe(want));
});

describe("spreadsheet shorthand", () => {
  it.each([
    ["5k", "5000"],
    ["2.5m", "2500000"],
    ["3B", "3000000000"],
    ["1e3", "1000"],
    ["1.5e3", "1500"],
    ["5*", "5000"],
    ["12**", "12000000"],
    ["۵k", "5000"],
  ])("%s -> %s", (text, want) => {
    const r = parseNumber(text, MONEY);
    expect(r.ok).toBe(true);
    expect(r.value).toBe(want);
  });

  it("is a no-op for plain numbers", () => {
    expect(parseNumber("1,234.5", MONEY).value).toBe("1234.5");
    expect(parseNumber("10/2", MONEY).value).toBe("10.2");
  });

  it("changes nothing when the group is off: 5k is refused, never read as 5", () => {
    expect(parseNumber("5k").ok).toBe(false);
    expect(parseNumber("5*").ok).toBe(false);
    expect(parseNumber("=1+1").ok).toBe(false);
  });

  it("number fields take no zeros shorthand", () => {
    expect(parseNumber("5k", NUMBER).ok).toBe(false);
    expect(parseNumber("5*", NUMBER).ok).toBe(false);
  });

  it("an absurd exponent is not read as a number", () => {
    expect(parseNumber("1e99", MONEY).ok).toBe(false);
  });
});

describe("formulas", () => {
  it.each([
    ["=120+30", "150"],
    ["= 120 + 30", "150"],
    ["=2+3*4", "14"],
    ["=(2+3)*4", "20"],
    ["=10/4", "2.5"],
    ["=1/3", "0.333333"],
    ["=2/3", "0.666667"],
    ["=-2/3", "-0.666667"],
    ["=1/2000000", "0.000001"],
    ["=1/4000000", "0"],
    ["=0.1+0.2", "0.3"],
    ["=-3+5", "2"],
    ["=2*-3", "-6"],
    ["=1,000+500", "1500"],
    ["=12×3", "36"],
    ["=100÷8", "12.5"],
  ])("%s -> %s", (text, want) => {
    expect(evalFormula(text, true)).toBe(want);
    const r = parseNumber(text, { ...MONEY, signed: true });
    expect(r.ok).toBe(true);
    expect(r.value).toBe(want);
  });

  it("k/m suffixes inside a formula only in money fields", () => {
    expect(parseNumber("=5k+1", MONEY).value).toBe("5001");
    expect(parseNumber("=5k+1", NUMBER).ok).toBe(false);
  });

  it("rejects divide by zero, junk, dangling operators and code", () => {
    for (const bad of [
      "=1/0",
      "=",
      "=1+",
      "=abc",
      "=2**3",
      "=alert(1)",
      "=1+(2",
      "=(1))",
      "=1/(2-2)",
      "=constructor",
    ]) {
      expect(parseNumber(bad, MONEY).ok).toBe(false);
    }
  });

  it("is exact with big values and refuses oversize ones", () => {
    expect(evalFormula("=999999999999*999999999999", false)).toBe("999999999998000000000001");
    expect(evalFormula(`=${"9".repeat(40)}+1`, false)).toBeNull();
    expect(evalFormula(`=${"1+".repeat(150)}1`, false)).toBeNull();
    expect(evalFormula(`=${"(".repeat(60)}1${")".repeat(60)}`, false)).toBeNull();
  });

  it("a negative result needs a signed field", () => {
    expect(parseNumber("=2-5", MONEY).ok).toBe(false);
    expect(parseNumber("=2-5", { ...MONEY, signed: true }).value).toBe("-3");
  });

  it("the decimal mark of the field is honoured", () => {
    expect(parseNumber("=1,5+1", { ...MONEY, decimalMark: "," }).value).toBe("2.5");
  });
});

describe("sheet prefs", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDevicePrefCache();
  });

  it("is on by default, and switching the group off silences every shortcut", () => {
    expect(getSheetPrefs().on).toBe(true);
    setDevicePref(SHEET_PREF.enabled, false);
    const p = getSheetPrefs();
    expect(p.on).toBe(false);
    expect(p.zeros || p.formula || p.enterDown || p.fillDown || p.todayKey).toBe(false);
    expect(fastOptionsFor(p, "money")).toBeUndefined();
  });

  it("the defaults apply, and each option can be switched off", () => {
    let p = getSheetPrefs();
    expect(p).toMatchObject({ on: true, zeros: true, formula: true, enterDown: false, fillDown: true, todayKey: true });
    expect(fastOptionsFor(p, "money")).toEqual({ zeros: true, formula: true });
    expect(fastOptionsFor(p, "number")).toEqual({ zeros: false, formula: true });
    expect(fastOptionsFor(p, undefined)).toBeUndefined();
    setDevicePref(SHEET_PREF.zeros, false);
    setDevicePref(SHEET_PREF.enter, "down");
    p = getSheetPrefs();
    expect(p.enterDown).toBe(true);
    expect(fastOptionsFor(p, "money")).toEqual({ zeros: false, formula: true });
    setDevicePref(SHEET_PREF.formula, false);
    expect(fastOptionsFor(getSheetPrefs(), "money")).toBeUndefined();
  });
});
