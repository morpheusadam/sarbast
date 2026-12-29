import { isoDate } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { change, dollarCents, homeRange, isBareShop } from "./period";

const none = { from: "", to: "" };

describe("the periods of the shop home", () => {
  it("counts a year from the fiscal year's first day", () => {
    expect(homeRange(isoDate("2026-05-01"), "year", "en", none, false, isoDate("2026-03-21"))).toEqual({
      from: "2026-03-21",
      to: "2026-05-01",
      prev_from: "2025-03-21",
      prev_to: "2025-05-01",
    });
  });

  it("compares today with the same weekday a week ago", () => {
    expect(homeRange(isoDate("2026-12-29"), "today", "fa", none)).toEqual({
      from: "2026-12-29",
      to: "2026-12-29",
      prev_from: "2026-12-22",
      prev_to: "2026-12-22",
    });
  });

  it("starts a Persian week on Saturday and compares the same days of the week before", () => {
    // 2026-12-29 is a Tuesday
    expect(homeRange(isoDate("2026-12-29"), "week", "fa", none)).toEqual({
      from: "2026-12-26",
      to: "2026-12-29",
      prev_from: "2026-12-19",
      prev_to: "2026-12-22",
    });
  });

  it("counts months in the Persian calendar for Persian", () => {
    // 1405 Dey 8; Dey starts 22 December, Azar started 22 November
    expect(homeRange(isoDate("2026-12-29"), "month", "fa", none)).toEqual({
      from: "2026-12-22",
      to: "2026-12-29",
      prev_from: "2026-11-22",
      prev_to: "2026-11-29",
    });
  });

  it("never lets the earlier period run into this one", () => {
    const r = homeRange(isoDate("2026-03-31"), "month", "en", none);
    expect(r.prev_to).toBe("2026-02-28");
  });

  it("takes the same length before a chosen range", () => {
    expect(homeRange(isoDate("2026-12-29"), "custom", "en", { from: "2026-12-10", to: "2026-12-19" })).toEqual({
      from: "2026-12-10",
      to: "2026-12-19",
      prev_from: "2026-11-30",
      prev_to: "2026-12-09",
    });
  });
});

describe("the figures of the shop home", () => {
  it("says nothing about change when there is nothing to compare with", () => {
    expect(change("500", "0")).toBeNull();
    expect(change("150", "100")).toBe(50);
    expect(change("50", "-100")).toBe(150);
  });

  it("estimates dollars from today's rate without floats", () => {
    // 1,200,000 toman at 60,000 a dollar is 20 dollars
    expect(dollarCents("1200000", "60000", 0)).toBe("2000");
    expect(dollarCents("1200000", "0", 0)).toBeNull();
  });
});

describe("the calendar of the reader", () => {
  it("starts a Persian reader's month on the Gregorian first when they keep that calendar", () => {
    const none = { from: "", to: "" };
    expect(homeRange("2026-03-10" as never, "month", "fa", none).from).toBe("2026-02-20");
    expect(homeRange("2026-03-10" as never, "month", "fa", none, false).from).toBe("2026-03-01");
  });
});

describe("a shop with nothing to show", () => {
  const none = { overdue: { count: 0 }, today: { count: 0 }, week: { count: 0 } };
  const money = (minor: string) => ({ amount: { minor }, foreign: [] });
  const empty = { counts: { invoices: 0, items: 0 }, cash: money("0"), cheques: { received: none, issued: none } };
  it("is bare only while there are no goods and no money", () => {
    expect(isBareShop(empty as never)).toBe(true);
    expect(isBareShop({ ...empty, cash: money("500") } as never)).toBe(false);
    expect(isBareShop({ ...empty, bills: { count: 1 } } as never)).toBe(false);
    expect(isBareShop({ ...empty, counts: { invoices: 0, items: 3 } } as never)).toBe(false);
  });
});
