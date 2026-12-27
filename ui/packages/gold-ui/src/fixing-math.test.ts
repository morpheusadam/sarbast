import { describe, expect, it } from "vitest";
import { rateAfterKaratChange } from "./fixing-math";

describe("fixing karat change keeps the rate (G-B13 / F56)", () => {
  it("takes the table rate of the new karat when there is one", () => {
    expect(rateAfterKaratChange("1000", "900")).toBe("900");
  });
  it("keeps what the user has when the table has no rate or a zero rate", () => {
    expect(rateAfterKaratChange("1000", undefined)).toBe("1000");
    expect(rateAfterKaratChange("1000", "0")).toBe("1000");
    expect(rateAfterKaratChange("1000", "000")).toBe("1000");
    expect(rateAfterKaratChange("", "")).toBe("");
  });
  it("fixing.tsx uses it", async () => {
    const raw = import.meta.glob("./fixing.tsx", { query: "?raw", import: "default", eager: true }) as Record<
      string,
      string
    >;
    expect(Object.values(raw)[0]).toContain("rateAfterKaratChange(");
  });
});
