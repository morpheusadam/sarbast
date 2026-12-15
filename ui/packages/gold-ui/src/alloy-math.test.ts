import { describe, expect, it } from "vitest";
import { type AlloyIn, alloyCalc } from "./alloy-math";

type Loose = { lines: readonly { weight: string; purity: string }[]; base: string; ingot: string; silverShare: string };
const calc = (i: Loose) => alloyCalc(i as unknown as AlloyIn);
const n = (v: string) => Number(v);

describe("alloyCalc (TAYAR_KARDAN)", () => {
  it("adds ingot gold to lift a low average up to the base purity", () => {
    const r = calc({ lines: [{ weight: "100", purity: "600" }], base: "750", ingot: "995", silverShare: "0" });
    expect(n(r.totalWeight)).toBe(100);
    expect(n(r.fine)).toBeCloseTo(60, 3);
    expect(n(r.average)).toBeCloseTo(600, 2);
    expect(n(r.ingotLoad)).toBeCloseTo(61.224, 2);
    expect(n(r.alloyLoad)).toBe(0);
  });

  it("adds copper and silver when the average is above the base purity", () => {
    const r = calc({ lines: [{ weight: "100", purity: "900" }], base: "750", ingot: "995", silverShare: "50" });
    expect(n(r.atBase)).toBeCloseTo(120, 3);
    expect(n(r.alloyLoad)).toBeCloseTo(20, 3);
    expect(n(r.silverLoad)).toBeCloseTo(10, 3);
    expect(n(r.copperLoad)).toBeCloseTo(10, 3);
    expect(n(r.ingotLoad)).toBe(0);
  });

  it("needs nothing when the average already equals the base purity", () => {
    const r = calc({
      lines: [
        { weight: "50", purity: "750" },
        { weight: "50", purity: "750" },
      ],
      base: "750",
      ingot: "995",
      silverShare: "30",
    });
    expect(n(r.average)).toBeCloseTo(750, 2);
    expect(n(r.ingotLoad)).toBe(0);
    expect(n(r.alloyLoad)).toBe(0);
  });

  it("averages several lines by fine weight", () => {
    const r = calc({
      lines: [
        { weight: "100", purity: "900" },
        { weight: "100", purity: "600" },
      ],
      base: "750",
      ingot: "995",
      silverShare: "0",
    });
    expect(n(r.fine)).toBeCloseTo(150, 3);
    expect(n(r.average)).toBeCloseTo(750, 2);
  });

  it("returns zeros for an empty list", () => {
    const r = calc({ lines: [], base: "750", ingot: "995", silverShare: "0" });
    expect(n(r.totalWeight)).toBe(0);
    expect(n(r.ingotLoad)).toBe(0);
  });
});
