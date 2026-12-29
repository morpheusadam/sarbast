import { describe, expect, it } from "vitest";
import { effectiveProfile, presetForLocale, profileForLocale } from "./setup-defaults";

describe("setup defaults", () => {
  it("picks the country from the setup language, not a fixed fallback", () => {
    expect(presetForLocale("fa")).toBe("iran");
    expect(presetForLocale("ckb")).toBe("krg");
    expect(profileForLocale("fa").preset).toBe("iran");
  });

  it("counts a sales & inventory shop in Iran in Toman, and nobody else", () => {
    const p = profileForLocale("fa");
    expect(effectiveProfile(p, "inventory")).toMatchObject({ currency: "IRT", rounding_minor: "100" });
    expect(effectiveProfile(p, "gold").currency).toBe("IRR");
    expect(effectiveProfile(profileForLocale("ckb"), "inventory").currency).toBe("IQD");
  });

  it("turns VAT off for the gold edition only", () => {
    const p = profileForLocale("fa");
    expect(p.tax_rate_pct).not.toBe("0");
    expect(effectiveProfile(p, "gold").tax_rate_pct).toBe("0");
    expect(effectiveProfile(p, "general").tax_rate_pct).toBe(p.tax_rate_pct);
  });
});
