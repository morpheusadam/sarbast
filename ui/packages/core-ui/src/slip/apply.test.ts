import { describe, expect, it } from "vitest";
import { toBaseAmount } from "./apply";

describe("toBaseAmount", () => {
  it("divides rial by ten exactly for a toman base and keeps the remainder", () => {
    expect(toBaseAmount("12340", "rial", "IRT")).toBe("1234");
    expect(toBaseAmount("12345", "rial", "IRT")).toBe("1234.5");
    expect(toBaseAmount("5", "rial", "IRT")).toBe("0.5");
    expect(toBaseAmount("0", "rial", "IRT")).toBe("0");
  });
  it("never returns the digits unchanged for rial into toman", () => {
    expect(toBaseAmount("100", "rial", "IRT")).not.toBe("100");
  });
  it("appends a zero for toman into a rial base", () => {
    expect(toBaseAmount("5000", "toman", "IRR")).toBe("50000");
  });
  it("keeps matching units and refuses non-digits", () => {
    expect(toBaseAmount("700", "toman", "IRT")).toBe("700");
    expect(toBaseAmount("700", "rial", "IRR")).toBe("700");
    expect(toBaseAmount("7a", "rial", "IRT")).toBe("");
  });
});
