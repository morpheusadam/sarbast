import { afterEach, describe, expect, it, vi } from "vitest";
import { addDaysIso, localDayOf, localToday, toLocalIsoDate } from "./local-date";

afterEach(() => vi.useRealTimers());

describe("business date is the local calendar day, never the UTC day (FAM-8, F4)", () => {
  it("formats a local midnight as that local day", () => {
    // 00:30 on 25 Dec local time: the UTC day can still be 24 Dec in a zone ahead of UTC.
    expect(toLocalIsoDate(new Date(2026, 11, 25, 0, 30))).toBe("2026-12-25");
    expect(toLocalIsoDate(new Date(2026, 11, 25, 23, 59))).toBe("2026-12-25");
  });
  it("today follows the system clock's local day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 0, 5));
    expect(localToday()).toBe("2026-01-01");
    expect(localDayOf(new Date(2026, 5, 9, 0, 1).getTime())).toBe("2026-06-09");
  });
  it("adds days by calendar, across month and year ends and leap days", () => {
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysIso("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("counts a bad input from today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 10, 12));
    expect(addDaysIso("garbage", 2)).toBe("2026-07-12");
  });
});
