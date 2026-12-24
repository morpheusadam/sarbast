import { describe, expect, it } from "vitest";
import { reportDefaultTo } from "./lib";
describe("reportDefaultTo (D21)", () => {
  it("keeps the working date when nothing is later", () => {
    expect(reportDefaultTo("2026-12-24", null)).toBe("2026-12-24");
    expect(reportDefaultTo("2026-12-24", undefined)).toBe("2026-12-24");
    expect(reportDefaultTo("2026-12-24", "2026-12-20")).toBe("2026-12-24");
  });
  it("reaches the latest posted document when it is later", () => {
    expect(reportDefaultTo("2026-12-24", "2027-01-03")).toBe("2027-01-03");
  });
  it("ignores malformed dates", () => {
    expect(reportDefaultTo("2026-12-24", "soon")).toBe("2026-12-24");
  });
});
