import { intStr } from "@sarbast/client-core";
import { type MessageKey, translate } from "@sarbast/i18n";
import { describe, expect, it } from "vitest";
import { amountInWords } from "./words";

const words = (unit: string, minor: string, locale: "fa" | "en" | "ar") =>
  amountInWords(
    { unit, minor: intStr(minor) },
    locale,
    translate(`kit.currency.${unit.toLowerCase()}` as MessageKey, locale),
    String,
  );

describe("amount in words", () => {
  it("names toman and euro, not their codes", () => {
    expect(words("IRT", "2000", "fa")).toContain("تومان");
    expect(words("EUR", "200", "en")).not.toContain("EUR");
  });
  it("is left out where numbers cannot be spelled", () => {
    expect(words("IRT", "2000", "ar")).toBeNull();
  });
});
