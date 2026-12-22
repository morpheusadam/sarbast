import { describe, expect, it } from "vitest";
import { goldStartSteps } from "./start-steps";

const today = "2026-12-22";

describe("goldStartSteps", () => {
  it("a new gold shop has all three steps to do", () => {
    const steps = goldStartSteps({ today });
    expect(steps.map((s) => s.id)).toEqual(["rates", "tag", "counter"]);
    expect(steps.every((s) => !s.done)).toBe(true);
  });

  it("yesterday's rates do not count as today's", () => {
    const steps = goldStartSteps({ today, rateDate: "2026-12-21", hasSellRate: true });
    expect(steps[0]?.done).toBe(false);
    expect(goldStartSteps({ today, rateDate: today, hasSellRate: true })[0]?.done).toBe(true);
  });

  it("a rate row with no sell price is not done", () => {
    expect(goldStartSteps({ today, rateDate: today, hasSellRate: false })[0]?.done).toBe(false);
  });

  it("tag and counter come from the tag list", () => {
    const steps = goldStartSteps({ today, rateDate: today, hasSellRate: true, tagCount: 4, soldCount: 0 });
    expect(steps.map((s) => s.done)).toEqual([true, true, false]);
    expect(goldStartSteps({ today, tagCount: 4, soldCount: 1 })[2]?.done).toBe(true);
  });
});
