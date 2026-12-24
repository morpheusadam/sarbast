import { describe, expect, it } from "vitest";
import { coinCount } from "./lib";

describe("coinCount (coin count field)", () => {
  it.each([
    ["6", 6],
    ["1,250", 1250],
    ["1 250", 1250],
    ["999999", 999999],
  ])("%s -> %i", (t, want) => expect(coinCount(t)).toBe(want));
  it.each([["0"], [""], ["1.5"], ["-3"], ["abc"], ["1000000"]])("%s is not a count", (t) =>
    expect(coinCount(t)).toBe(0),
  );
});
