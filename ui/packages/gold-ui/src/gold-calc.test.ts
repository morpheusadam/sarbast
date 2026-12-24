import { describe, expect, it } from "vitest";
import {
  convertPurity,
  gramsToMazaneh,
  mazanehOfKaratToGrams,
  mazanehToGrams,
  ounceToKg995,
  ounceToUsdPerGram,
  perGramFromMazaneh,
  weightFromTotal,
} from "./gold-calc";

describe("gold calculator (D9)", () => {
  it("turns mazaneh into grams of 750 and back", () => {
    expect(mazanehToGrams("1")).toBe("4.332");
    expect(mazanehToGrams("10")).toBe("43.318");
    expect(gramsToMazaneh("43.318")).toBe("10.0000");
  });
  it("tells the mazaneh in other purities", () => {
    // 1 mazaneh of 750 holds 3.24885 g fine = 3.713 g of 875 (21k)
    expect(mazanehOfKaratToGrams("1", 21)).toBe("3.713");
    expect(mazanehOfKaratToGrams("1", 18)).toBe("4.332");
  });
  it("makes a price per mazaneh a price per gram", () => {
    expect(perGramFromMazaneh("43318000", "4.3318", 0)).toBe("10000000");
  });
  it("converts purities 740 / 750 / 995 by the per mille", () => {
    expect(convertPurity("100", 750, 995)).toBe("75.377");
    expect(convertPurity("100", 995, 750)).toBe("132.667");
    expect(convertPurity("100", 740, 750)).toBe("98.667");
  });
  it("turns an ounce price into per gram and per kg of 995", () => {
    expect(ounceToUsdPerGram("3952.0")).toBe("127.0597");
    expect(ounceToKg995("3952.0")).toBe("126424.48");
  });
  it("finds the weight of a total at a price", () => {
    expect(weightFromTotal("1000000", "250000")).toBe("4.000");
  });
});
