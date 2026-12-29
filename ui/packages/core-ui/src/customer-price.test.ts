import type { Item } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { atPriceList } from "./customer-price";

const iqd = (minor: string) => ({ unit: "IQD", minor });
const item = {
  price: iqd("1000"),
  wholesale_price: iqd("800"),
  colleague_price: null,
  pack: { label: "box", size: "12", price: iqd("11000"), barcode: "" },
} as unknown as Item;

describe("atPriceList", () => {
  it("charges the list's price, and no more than that per piece in a pack", () => {
    const got = atPriceList(item, "wholesale");
    expect(got.price).toEqual(iqd("800"));
    expect(got.pack?.price).toBeNull();
  });
  it("keeps a pack that is already cheaper", () => {
    const cheap = { ...item, pack: { ...item.pack, price: iqd("9000") } } as Item;
    expect(atPriceList(cheap, "wholesale").pack?.price).toEqual(iqd("9000"));
  });
  it("sells at retail without a list or without a price on it", () => {
    expect(atPriceList(item, undefined)).toBe(item);
    expect(atPriceList(item, "colleague")).toBe(item);
  });
});
