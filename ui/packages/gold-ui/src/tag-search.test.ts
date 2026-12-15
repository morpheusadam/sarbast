import type { GoldTag } from "@sarbast/client-gold";
import { describe, expect, it } from "vitest";
import { findTagBy, tagsInRange } from "./tag-search";

const tag = (id: string, extra: Partial<GoldTag> = {}) => ({ id, tag: id, ...extra }) as GoldTag;
const stock = [
  tag("T-00009", { sale_code: "S9", rfid: "E200A", base_code: "B1" }),
  tag("T-00010", { sale_code: "S10" }),
  tag("T-00011"),
  tag("T-00100"),
];

/** Tahesab TETIKET_SANAD "جستجوي": a code is matched in the field the user picked. */
describe("findTagBy", () => {
  it("finds a piece by its work id, sale code, base code and rfid", () => {
    expect(findTagBy(stock, "t-00010", "tag")?.id).toBe("T-00010");
    expect(findTagBy(stock, "s9", "sale_code")?.id).toBe("T-00009");
    expect(findTagBy(stock, "B1", "base_code")?.id).toBe("T-00009");
    expect(findTagBy(stock, "e200a", "rfid")?.id).toBe("T-00009");
  });
  it("does not match a code in the wrong field or an empty code", () => {
    expect(findTagBy(stock, "S9", "tag")).toBeUndefined();
    expect(findTagBy(stock, "T-00011", "sale_code")).toBeUndefined();
    expect(findTagBy(stock, "  ", "tag")).toBeUndefined();
  });
});

/** Tahesab TETIKET_MANUAL_PRINT "نمايش محدوده شناسه کار". */
describe("tagsInRange", () => {
  it("keeps the ids from the first to the last, both included", () => {
    expect(tagsInRange(stock, "T-00010", "T-00011").map((x) => x.id)).toEqual(["T-00010", "T-00011"]);
  });
  it("treats an empty end as open", () => {
    expect(tagsInRange(stock, "T-00011", "").map((x) => x.id)).toEqual(["T-00011", "T-00100"]);
    expect(tagsInRange(stock, "", "T-00009").map((x) => x.id)).toEqual(["T-00009"]);
  });
});
