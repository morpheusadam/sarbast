import { afterEach, describe, expect, it } from "vitest";
import { getWorkingDate, isRealIsoDate, setWorkingDate } from "./working-date";

afterEach(() => setWorkingDate(null));

describe("session working date (exam row 6)", () => {
  it("starts empty, holds a valid date and clears again", () => {
    expect(getWorkingDate()).toBeNull();
    setWorkingDate("2026-12-01");
    expect(getWorkingDate()).toBe("2026-12-01");
    setWorkingDate(null);
    expect(getWorkingDate()).toBeNull();
  });
  it("refuses dates that do not exist", () => {
    setWorkingDate("2026-02-30");
    expect(getWorkingDate()).toBeNull();
    expect(isRealIsoDate("2026-13-01")).toBe(false);
    expect(isRealIsoDate("2026-12-31")).toBe(true);
  });
});
