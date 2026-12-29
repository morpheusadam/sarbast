import type { Item, StockCountLine } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { countedByCode, inViewOnce } from "./count-scan";

const lines = [{ item_id: "a", code: "IT-1" }] as unknown as StockCountLine[];
const goods = new Map([["a", { barcode: "111", pack: { barcode: "999", size: "12" } } as unknown as Item]]);

describe("counting by scanning", () => {
  it("counts a pack's code as every piece in it", () => {
    expect(countedByCode(lines, goods, "111")?.pieces).toBe("1");
    expect(countedByCode(lines, goods, "999")?.pieces).toBe("12");
    expect(countedByCode(lines, goods, "it-1")?.pieces).toBe("1");
    expect(countedByCode(lines, goods, "555")).toBeNull();
  });
  it("counts a code held in front of the camera once", () => {
    let at = 0;
    const fresh = inViewOnce(() => at);
    const reads = [0, 500, 1500, 3000, 4500, 6600].map((t) => {
      at = t;
      return fresh("111");
    });
    expect(reads).toEqual([true, false, false, false, false, true]);
  });
});
