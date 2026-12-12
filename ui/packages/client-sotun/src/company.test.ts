import { describe, expect, it } from "vitest";
import { companySlug } from "./adapters/setup";

describe("companySlug", () => {
  it("keeps latin words and adds a lowercase tail", () => {
    expect(companySlug("Test Company!", () => 0)).toBe("test-company-00000");
  });

  it("falls back for names without latin letters", () => {
    expect(companySlug("شرکت آزمایشی", () => 0.5)).toMatch(/^company-[0-9a-z]{5}$/);
  });

  it("always satisfies the workspace id pattern", () => {
    for (const name of ["  --  ", "A".repeat(80), "ä ö ü"]) {
      expect(companySlug(name)).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    }
  });
});
