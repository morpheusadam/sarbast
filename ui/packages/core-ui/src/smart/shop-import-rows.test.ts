import { describe, expect, it } from "vitest";
import { dayOf, goodsRows, groupSales, saleRows } from "./shop-import-rows";

describe("shop import rows", () => {
  it("reads goods with shop columns and skips the title row", () => {
    const rows = goodsRows("نام\tکد\tبارکد\tواحد\tفروش\tخرید\tموجودی\nقابلمه\tA1\t\tعدد\t۲۵۰,۰۰۰\t۲۰۰۰۰۰\t۱۲\n\tA2", [
      "نام",
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "قابلمه", price: "250000", cost: "200000", stock: "12", error: null });
    expect(rows[1]?.error).toBe("name");
  });

  it("reads days of both calendars", () => {
    expect(dayOf("1405/10/08", "x")).toBe("2026-12-29");
    expect(dayOf("2026-1-5", "x")).toBe("2026-01-05");
    expect(dayOf("", "2026-01-01")).toBe("2026-01-01");
    expect(dayOf("soon", "x")).toBeNull();
  });

  it("finds goods by name or code and groups one sale per day and customer", () => {
    const items = [{ id: "i1", name: "قابلمه", code: "A1" }];
    const rows = saleRows(
      "date,customer,goods,qty,price\n2026-01-05,Sara,قابلمه,2,100\n2026-01-05,sara,A1,1,100\n2026-01-05,,tray,1,5",
      ["date"],
      items,
      "2026-01-09",
    );
    expect(rows.map((r) => r.error)).toEqual([null, null, "goods"]);
    expect(groupSales(rows.filter((r) => !r.error))).toHaveLength(1);
  });
});
