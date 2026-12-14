import { describe, expect, it } from "vitest";
import {
  displayToIso,
  gregorianToJalali,
  isJalaliLeap,
  isoToDisplay,
  jalaliMonthLength,
  jalaliToGregorian,
} from "@sarbast/ui-kit";

const KNOWN: [string, [number, number, number]][] = [
  ["2021-03-21", [1400, 1, 1]],
  ["2021-03-20", [1399, 12, 30]],
  ["2024-03-20", [1403, 1, 1]],
  ["2001-01-01", [1379, 10, 12]],
  ["1979-02-11", [1357, 11, 22]],
  ["2025-12-22", [1404, 10, 1]],
  ["2026-03-21", [1405, 1, 1]],
  ["2026-12-23", [1405, 10, 2]],
];

describe("jalali calendar", () => {
  it("converts known dates both ways", () => {
    for (const [iso, [jy, jm, jd]] of KNOWN) {
      const [gy, gm, gd] = iso.split("-").map(Number) as [number, number, number];
      expect(gregorianToJalali(gy, gm, gd)).toEqual({ y: jy, m: jm, d: jd });
      expect(jalaliToGregorian(jy, jm, jd)).toEqual({ y: gy, m: gm, d: gd });
    }
  });
  it("knows leap years and month lengths", () => {
    expect(isJalaliLeap(1399)).toBe(true);
    expect(isJalaliLeap(1403)).toBe(true);
    expect(isJalaliLeap(1404)).toBe(false);
    expect(jalaliMonthLength(1399, 12)).toBe(30);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliMonthLength(1404, 7)).toBe(30);
    expect(jalaliMonthLength(1404, 6)).toBe(31);
  });
  it("round-trips every day of 1380-1420", () => {
    const start = Date.UTC(2001, 2, 21);
    for (let i = 0; i < 365 * 40; i += 1) {
      const d = new Date(start + i * 86_400_000);
      const g = { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
      const j = gregorianToJalali(g.y, g.m, g.d);
      expect(jalaliToGregorian(j.y, j.m, j.d)).toEqual(g);
    }
  });
  it("formats and parses typed dates", () => {
    expect(isoToDisplay("2026-12-23", "jalali", "persian")).toBe("۱۴۰۵/۱۰/۰۲");
    expect(isoToDisplay("2026-12-23", "jalali", "latn")).toBe("1405/10/02");
    expect(isoToDisplay("2026-12-23", "gregorian", "latn")).toBe("2026/12/23");
    expect(displayToIso("۱۴۰۵/۱۰/۰۲", "jalali")).toBe("2026-12-23");
    expect(displayToIso("1405-10-2", "jalali")).toBe("2026-12-23");
    expect(displayToIso("05/10/02", "jalali")).toBe("2026-12-23");
    expect(displayToIso("١٤٠٥.١٠.٠٢", "jalali")).toBe("2026-12-23");
    expect(displayToIso("1404/12/30", "jalali")).toBeNull();
    expect(displayToIso("1405/13/01", "jalali")).toBeNull();
    expect(displayToIso("abc", "jalali")).toBeNull();
    expect(displayToIso("2026/2/29", "gregorian")).toBeNull();
    expect(displayToIso("2024/2/29", "gregorian")).toBe("2024-02-29");
  });
});
