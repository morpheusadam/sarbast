import { parseUserDecimal } from "@sarbast/client-core";
import { parseNumber } from "@sarbast/ui-kit";
import { describe, expect, it } from "vitest";

/**
 * The typing parser (ui-kit NumberInput) and the amount parser the screens use (client-core)
 * must read the same text the same way: a number, or nothing. Never two different numbers.
 */
const TABLE: ReadonlyArray<readonly [string, string | null]> = [
  ["1234.5", "1234.5"],
  ["1,234.5", "1234.5"],
  ["1,234,567.89", "1234567.89"],
  ["1 234", "1234"],
  ["۱٬۲۳۴٫۵", "1234.5"],
  ["١٢٣٤٫٥", "1234.5"],
  ["۱،۲۳۴", "1234"],
  ["۰٫۱۲۵", "0.125"],
  ["0.125", "0.125"],
  ["-500", "-500"],
  ["−500", "-500"],
  ["1.234,56", null],
  ["۱٫۲۳۴٬۵۶", null],
  ["1.5,000", null],
  ["1.2.3", null],
  ["5-3", null],
  ["--5", null],
  ["5k", null],
  ["abc", null],
];

describe("one reading of typed numbers across both parsers (A8-5)", () => {
  it.each(TABLE)("%s -> %s", (text, want) => {
    const typed = parseNumber(text, { signed: true });
    expect(typed.ok ? typed.value : null).toBe(want);
    expect(parseUserDecimal(text)).toBe(want);
  });
});
