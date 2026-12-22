import { describe, expect, it } from "vitest";
import { doneCount, nextStep, startSteps } from "./start-steps";

describe("startSteps", () => {
  it("an empty shop has all five steps to do, in order", () => {
    const steps = startSteps({});
    expect(steps.map((s) => s.id)).toEqual(["contact", "item", "sale", "receive", "backup"]);
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(doneCount(steps)).toBe(0);
    expect(nextStep(steps)?.id).toBe("contact");
  });

  it("derives done from the data, not from flags", () => {
    const steps = startSteps({ parties: 3, items: 0, sales: 2, receipts: 0, lastBackup: "" });
    expect(steps.map((s) => s.done)).toEqual([true, false, true, false, false]);
    expect(doneCount(steps)).toBe(2);
  });

  it("the next step is the first undone one even when a later step is done", () => {
    const steps = startSteps({ parties: 1, items: 0, sales: 5, receipts: 1, lastBackup: "2026-12-01T03:00:00Z" });
    expect(nextStep(steps)?.id).toBe("item");
  });

  it("everything done leaves no next step", () => {
    const steps = startSteps({ parties: 1, items: 1, sales: 1, receipts: 1, lastBackup: "2026-12-01T03:00:00Z" });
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
