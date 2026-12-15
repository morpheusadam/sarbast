import { beforeEach, describe, expect, it } from "vitest";
import { isoToDisplay } from "./calendar";
import { resetDevicePrefCache, setDevicePref } from "./device-prefs";
import { applyLookPrefs, EFFECT_PREF, excelDecimalCell, lookVars, shortYear, withExcelDecimal } from "./pref-effects";

beforeEach(() => {
  localStorage.clear();
  resetDevicePrefCache();
  document.documentElement.removeAttribute("style");
});

describe("excel decimal", () => {
  it("swaps only the last point of a plain decimal", () => {
    expect(excelDecimalCell("1,234.50", "/")).toBe("1,234/50");
    expect(excelDecimalCell("12.5", ",")).toBe("12,5");
    expect(excelDecimalCell("12.5", ".")).toBe("12.5");
    expect(excelDecimalCell("v1.2 beta", ",")).toBe("v1.2 beta");
  });
  it("follows the device choice", () => {
    setDevicePref(EFFECT_PREF.excelDecimal, ",");
    expect(withExcelDecimal([["a", "3.25"]])).toEqual([["a", "3,25"]]);
  });
});

describe("short year", () => {
  it("cuts the century of a Jalali year", () => {
    expect(shortYear("1405/10/02")).toBe("05/10/02");
    expect(shortYear("۱۴۰۵/۱۰/۰۲")).toBe("۰۵/۱۰/۰۲");
  });
  it("is applied to Jalali dates only when the device asks for it", () => {
    expect(isoToDisplay("2026-12-23", "jalali", "latn")).toBe("1405/10/02");
    setDevicePref(EFFECT_PREF.fullYear, false);
    expect(isoToDisplay("2026-12-23", "jalali", "latn")).toBe("05/10/02");
    expect(isoToDisplay("2026-12-23", "gregorian", "latn")).toBe("2026/12/23");
  });
});

describe("look", () => {
  it("sets nothing while every colour is the default", () => {
    applyLookPrefs();
    expect(document.documentElement.hasAttribute("data-pref-row")).toBe(false);
  });
  it("sets a variable and a flag for a changed colour and rejects bad input", () => {
    setDevicePref(EFFECT_PREF.rowColor, "#112233");
    setDevicePref(EFFECT_PREF.bgColor, "red");
    setDevicePref(EFFECT_PREF.bgImage, "javascript:alert(1)");
    applyLookPrefs();
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--pref-row-bg")).toBe("#112233");
    expect(root.hasAttribute("data-pref-row")).toBe(true);
    expect(root.hasAttribute("data-pref-bg")).toBe(false);
    expect(root.hasAttribute("data-pref-image")).toBe(false);
    expect(lookVars(() => "https://x.test/a.png")["--pref-bg-image"]).toContain("https://x.test/a.png");
  });
});
