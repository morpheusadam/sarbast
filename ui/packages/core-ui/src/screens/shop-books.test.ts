import { describe, expect, it } from "vitest";
import { wireRate } from "../fx-math";
import { allPages } from "./shop-books";

describe("shop books", () => {
  it("sends the rate on screen, typed or from the table, with a decimal point", () => {
    expect(wireRate("", "1500")).toBe("1500");
    expect(wireRate(undefined, "1500")).toBe("1500");
    expect(wireRate(" 1450,5 ", "1500")).toBe("1450.5");
    expect(wireRate("", undefined)).toBe("");
  });

  it("takes every page before printing", async () => {
    const all = [1, 2, 3, 4, 5];
    const got = await allPages(async (offset) => ({ rows: all.slice(offset, offset + 2), total: all.length }));
    expect(got.rows).toEqual(all);
  });
});
