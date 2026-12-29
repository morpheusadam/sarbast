import { describe, expect, it } from "vitest";
import { convertMinor, discountText, invoiceSum, lineSum, shareOut, typedAmount } from "./shop-invoice-math";

describe("shop invoice maths", () => {
  it("shares a whole discount over the lines without losing a unit", () => {
    const shares = shareOut(100n, [333n, 333n, 334n]);
    expect(shares.reduce((a, b) => a + b, 0n)).toBe(100n);
    expect(shareOut(100n, [0n, 0n])).toEqual([0n, 0n]);
  });

  it("takes tax after both discounts", () => {
    const lines = [lineSum("2", 1000n, 100n), lineSum("1", 100n, 0n)];
    expect(invoiceSum(lines, 200n, ["10", "0"])).toEqual({ subtotal: 2100n, discount: 300n, tax: 171n, total: 1971n });
  });

  it("reads a discount as an amount or a percent, and refuses nonsense", () => {
    expect(discountText("5%", "IRT", 2000n)).toBe(100n);
    expect(discountText("۵٪", "IRT", 2000n)).toBe(100n);
    expect(discountText("150", "IRT", 2000n)).toBe(150n);
    expect(discountText("", "IRT", 2000n)).toBe(0n);
    expect(discountText("120%", "IRT", 2000n)).toBeNull();
    expect(discountText("abc", "IRT", 2000n)).toBeNull();
  });

  it("goes from one currency to another through the base, and says so when a rate is missing", () => {
    const rate = (u: string) => (u === "USD" ? "1400" : "");
    expect(convertMinor(42000n, "IQD", "USD", "IQD", rate)).toBe(3000n);
    expect(convertMinor(3000n, "USD", "IQD", "IQD", rate)).toBe(42000n);
    expect(convertMinor(3000n, "EUR", "IQD", "IQD", rate)).toBeNull();
  });

  it("writes minor units the way a person types them", () => {
    expect(typedAmount(1250n, "USD")).toBe("12.5");
    expect(typedAmount(100000n, "USD")).toBe("1000");
    expect(typedAmount(1200n, "IQD")).toBe("1200");
  });
});
