import { describe, expect, it } from "vitest";
import { foldText, matchesText, matchRank } from "./text";

describe("text matching", () => {
  it("folds Arabic and Persian letter variants and digits", () => {
    expect(foldText("علي")).toBe(foldText("علی"));
    expect(foldText("كاظم")).toBe(foldText("کاظم"));
    expect(foldText("أحمد")).toBe(foldText("احمد"));
    expect(foldText("۱۲۳")).toBe("123");
  });
  it("matches across variants", () => {
    expect(matchesText("علی کاظمی", "علي كاظ")).toBe(true);
    expect(matchesText("Gold ring", "RING gol")).toBe(true);
    expect(matchesText("Gold ring", "chain")).toBe(false);
  });
  it("ranks starts before inner matches", () => {
    expect(matchRank("Ring gold", "ri")).toBe(0);
    expect(matchRank("Gold ring", "ri")).toBe(1);
    expect(matchRank("Goldring", "ri")).toBe(2);
  });
});
