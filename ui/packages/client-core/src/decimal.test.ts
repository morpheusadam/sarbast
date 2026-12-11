import { describe, expect, it } from "vitest";
import {
  decAdd,
  decCmp,
  decDiv,
  decIsZero,
  decMul,
  decNeg,
  decRound,
  decSub,
  decSum,
  parseUserDecimal,
  setDecimalMark,
  toUserDecimal,
} from "./decimal";

describe("decimal strings", () => {
  it("adds and subtracts exactly, beyond float precision", () => {
    expect(decAdd("0.1", "0.2")).toBe("0.3");
    expect(decAdd("9007199254740993", "1")).toBe("9007199254740994");
    expect(decSub("12.500", "0.75")).toBe("11.750");
    expect(decSub("1", "2.5")).toBe("-1.5");
  });

  it("multiplies with half-away-from-zero rounding", () => {
    expect(decMul("12.345", "125000", 0)).toBe("1543125");
    expect(decMul("2.5", "1", 0)).toBe("3");
    expect(decMul("-2.5", "1", 0)).toBe("-3");
    expect(decMul("4.350", "0.875", 3)).toBe("3.806");
  });

  it("divides and rounds", () => {
    expect(decDiv("10", "3", 2)).toBe("3.33");
    expect(decDiv("2", "3", 2)).toBe("0.67");
    expect(decDiv("1", "8", 3)).toBe("0.125");
    expect(() => decDiv("1", "0", 2)).toThrow(RangeError);
  });

  it("rounds, compares, sums and negates", () => {
    expect(decRound("1.005", 2)).toBe("1.01");
    expect(decRound("1250", 0)).toBe("1250");
    expect(decCmp("1.50", "1.5")).toBe(0);
    expect(decCmp("-1", "0")).toBe(-1);
    expect(decSum(["100", "250.5", "-50"])).toBe("300.5");
    expect(decNeg("0")).toBe("0");
    expect(decIsZero("0.000")).toBe(true);
  });

  it("parses Persian and Arabic-Indic user input", () => {
    expect(parseUserDecimal("۱٬۲۵۰٫۵")).toBe("1250.5");
    expect(parseUserDecimal("١٢٣")).toBe("123");
    expect(parseUserDecimal("1,000")).toBe("1000");
    expect(parseUserDecimal("abc")).toBeNull();
    expect(parseUserDecimal("")).toBeNull();
  });
});

describe("comma decimal mark (Turkish)", () => {
  it("reads and writes comma decimals with dot grouping", () => {
    setDecimalMark(",");
    try {
      expect(parseUserDecimal("1.250,5")).toBe("1250.5");
      expect(parseUserDecimal("1.250")).toBe("1250");
      expect(parseUserDecimal("0.125")).toBe("0.125");
      expect(parseUserDecimal("2,5")).toBe("2.5");
      expect(parseUserDecimal(toUserDecimal("1.250"))).toBe("1.250");
      expect(parseUserDecimal("1,2,3")).toBeNull();
    } finally {
      setDecimalMark(".");
    }
    expect(parseUserDecimal("1,250.5")).toBe("1250.5");
  });
});
