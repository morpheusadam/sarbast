import { setWorkingDate } from "@sarbast/ui-kit";
import { afterEach, describe, expect, it } from "vitest";
import { periodStart, todayIso, workingDate } from "./lib";

afterEach(() => setWorkingDate(null));

/** Exam row 6: report and statement periods count back from the working date. */
describe("core working date", () => {
  it("defaults to today and anchors periods on the working date", () => {
    expect(workingDate()).toBe(todayIso());
    setWorkingDate("2001-02-03");
    expect(workingDate()).toBe("2001-02-03");
    expect(periodStart(workingDate(), "today", "en")).toBe("2001-02-03");
  });
});
