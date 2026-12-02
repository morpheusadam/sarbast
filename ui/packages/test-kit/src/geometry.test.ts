import { describe, expect, it } from "vitest";
import { mirrorMismatches } from "./geometry";

describe("mirrorMismatches", () => {
  it("accepts a correctly mirrored layout within 1px", () => {
    const ltr = [{ geo: "rail", x: 0, width: 240 }];
    const rtl = [{ geo: "rail", x: 1040.5, width: 240 }];
    expect(mirrorMismatches(ltr, rtl, 1280)).toEqual([]);
  });
  it("reports a box that did not move", () => {
    const ltr = [{ geo: "rail", x: 0, width: 240 }];
    expect(mirrorMismatches(ltr, ltr, 1280)).toHaveLength(1);
  });
});
