import { describe, expect, it } from "vitest";
import { ean13Modules } from "./ean13";

describe("ean13Modules", () => {
  it("draws the published example symbol", () => {
    // 4006381333931: first digit 4 picks the parity LGLLGG for the left half
    const bits = ean13Modules("4006381333931");
    expect(bits).toHaveLength(95);
    expect(bits?.slice(0, 3)).toBe("101");
    expect(bits?.slice(3, 17)).toBe("00011010100111");
    expect(bits?.slice(45, 50)).toBe("01010");
    expect(bits?.slice(85, 92)).toBe("1100110");
    expect(bits?.slice(92)).toBe("101");
  });

  it("refuses a wrong check digit and other lengths", () => {
    expect(ean13Modules("4006381333930")).toBeNull();
    expect(ean13Modules("12345")).toBeNull();
    expect(ean13Modules("ABC")).toBeNull();
  });
});
