import { setWorkingDate } from "@sarbast/ui-kit";
import { afterEach, describe, expect, it } from "vitest";
import { localToday, workingDay } from "./lib";

afterEach(() => setWorkingDate(null));

/** Exam row 6: new gold documents, rates and report periods start from the session working date. */
describe("gold working day", () => {
  it("is today until a working date is set, then follows it", () => {
    expect(workingDay()).toBe(localToday());
    setWorkingDate("2001-02-03");
    expect(workingDay()).toBe("2001-02-03");
    setWorkingDate(null);
    expect(workingDay()).toBe(localToday());
  });
});
