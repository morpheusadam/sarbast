import { describe, expect, it } from "vitest";
import { doneCount, nextStep, startSteps } from "./start-steps";

describe("startSteps", () => {
  it("an empty company has all five steps to do, in order", () => {
    const steps = startSteps({});
    expect(steps.map((s) => s.id)).toEqual(["rates", "boxes", "contact", "opening", "voucher"]);
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(doneCount(steps)).toBe(0);
    expect(nextStep(steps)?.id).toBe("rates");
  });

  it("derives done from the data, not from flags", () => {
    const steps = startSteps({ rates: 2, boxes: 0, parties: 3, opening: 0, vouchers: 1 });
    expect(steps.map((s) => s.done)).toEqual([true, false, true, false, true]);
    expect(doneCount(steps)).toBe(3);
  });

  it("the next step is the first undone one even when a later step is done", () => {
    const steps = startSteps({ rates: 1, boxes: 0, parties: 1, opening: 1, vouchers: 5 });
    expect(nextStep(steps)?.id).toBe("boxes");
  });

  it("everything done leaves no next step", () => {
    const steps = startSteps({ rates: 1, boxes: 1, parties: 1, opening: 1, vouchers: 1 });
    expect(steps.every((s) => s.done)).toBe(true);
    expect(nextStep(steps)).toBeUndefined();
    expect(doneCount(steps)).toBe(5);
  });

  it("every step points at a route and a translation key", () => {
    for (const s of startSteps({})) {
      expect(s.href.to.startsWith("/")).toBe(true);
      expect(s.labelKey.startsWith("core.home.start.")).toBe(true);
    }
  });
});
