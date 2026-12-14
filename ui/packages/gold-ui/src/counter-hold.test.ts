import { beforeEach, describe, expect, it } from "vitest";
import { type Draft, readDraft, writeDraft } from "./counter-hold";

const draft: Draft = {
  party: "p1",
  lines: [{ tagId: "t1", name: "Ring", discount: "0", profit: "" }],
  trades: [],
  extras: [],
  invDiscount: "5",
  taxExempt: true,
};

describe("counter draft", () => {
  beforeEach(() => localStorage.clear());
  it("survives a reload and clears when the basket is empty", () => {
    expect(readDraft()).toBeNull();
    writeDraft(draft);
    expect(readDraft()).toEqual(draft);
    writeDraft(null);
    expect(readDraft()).toBeNull();
  });
  it("ignores a broken stored value", () => {
    localStorage.setItem("sarbast.gold.counter-draft", "{not json");
    expect(readDraft()).toBeNull();
  });
});
