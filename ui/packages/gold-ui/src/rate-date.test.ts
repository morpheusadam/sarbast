import { describe, expect, it } from "vitest";
import { rateDateOn } from "./lib";

const rows = [
  { code: "USD", rate: "1310", date: "2026-12-01" },
  { code: "USD", rate: "1320", date: "2026-12-10" },
  { code: "EUR", rate: "1500" },
];

describe("rateDateOn", () => {
  it("names the day of the table row in force", () => {
    expect(rateDateOn(rows, "USD", "2026-12-12")).toBe("2026-12-10");
    expect(rateDateOn(rows, "USD", "2026-12-05")).toBe("2026-12-01");
  });
  it("is empty for an undated row and null without any row", () => {
    expect(rateDateOn(rows, "EUR", "2026-12-12")).toBe("");
    expect(rateDateOn(rows, "GBP", "2026-12-12")).toBeNull();
    expect(rateDateOn(rows, "USD", "2026-11-01")).toBeNull();
  });
});
