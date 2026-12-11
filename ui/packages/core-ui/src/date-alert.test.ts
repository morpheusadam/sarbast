import { describe, expect, it } from "vitest";
import { dateAlert } from "./lib";
describe("dateAlert", () => {
  it("is quiet for today and bad input", () => {
    expect(dateAlert("2026-12-12", "2026-12-12")).toBeNull();
    expect(dateAlert("", "2026-12-12")).toBeNull();
  });
  it("flags other days and far dates", () => {
    expect(dateAlert("2026-12-10", "2026-12-12")).toBe("not_today");
    expect(dateAlert("2026-11-01", "2026-12-12")).toBe("far");
    expect(dateAlert("2027-03-01", "2026-12-12")).toBe("far");
  });
});
