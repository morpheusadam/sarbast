import type { GoldTag } from "@sarbast/client-gold";
import { describe, expect, it } from "vitest";
import { counterTextErrors, type Extra, type Line, NO_TENDERS, type Tenders } from "./counter-math";

// Only the typed text matters for the gate, so the tag is a stub.
const tag = {} as GoldTag;
const line = (over: Partial<Line> = {}): Line => ({ tag, discount: "", profit: "", ...over });
const extra = (discount = ""): Extra => ({ metal: "silver", weight: "1" as Extra["weight"], fineness: "925" as Extra["fineness"], rate: "100", discount });
const tenders = (over: Partial<Tenders> = {}): Tenders => ({ ...NO_TENDERS, ...over });

/** A8-3: non-empty text that is not a number must block the post; an empty optional field means none. */
describe("counterTextErrors", () => {
  it("is clean when every optional field is empty", () => {
    const r = counterTextErrors([line()], [extra()], NO_TENDERS);
    expect(r.any).toBe(false);
  });

  it("accepts clean numbers", () => {
    const r = counterTextErrors([line({ discount: "5,000", profit: "7.5" })], [extra("1000")], tenders({ cash: "5000000" }));
    expect(r.any).toBe(false);
  });

  it("flags a tender that cannot be read (the 5.000.000 and 5k cases)", () => {
    expect(counterTextErrors([], [], tenders({ cash: "5k" })).tenders).toEqual(["cash"]);
    expect(counterTextErrors([], [], tenders({ card: "1.2.3" })).tenders).toEqual(["card"]);
    expect(counterTextErrors([], [], tenders({ transfer: "abc" })).any).toBe(true);
  });

  it("flags a line discount, a line profit and an extra discount that cannot be read", () => {
    const r = counterTextErrors([line(), line({ discount: "abc" }), line({ profit: "x" })], [extra("1.5.5")], NO_TENDERS);
    expect(r.lineDiscounts).toEqual([1]);
    expect(r.lineProfits).toEqual([2]);
    expect(r.extraDiscounts).toEqual([0]);
    expect(r.any).toBe(true);
  });

  it("flags a negative profit instead of treating it as none", () => {
    expect(counterTextErrors([line({ profit: "-5" })], [], NO_TENDERS).lineProfits).toEqual([0]);
  });
});
