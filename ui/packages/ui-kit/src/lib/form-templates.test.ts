import { describe, expect, it } from "vitest";
import { addTemplate, isDue, parseTemplates, removeTemplate, touchTemplate } from "./form-templates";

describe("form templates", () => {
  it("is due once every-N days have passed", () => {
    const t = { everyDays: 7, lastUsed: "2026-12-01" };
    expect(isDue(t, "2026-12-07")).toBe(false);
    expect(isDue(t, "2026-12-08")).toBe(true);
    expect(isDue({ lastUsed: "2026-12-01" }, "2027-01-01")).toBe(false);
  });
  it("adds, replaces by name, touches and removes", () => {
    let all = addTemplate([], { kind: "journal", name: " Rent ", payload: 1, everyDays: 30 }, "2026-12-01", "a");
    expect(all[0]).toMatchObject({ name: "Rent", everyDays: 30, lastUsed: "2026-12-01" });
    all = addTemplate(all, { kind: "journal", name: "Rent", payload: 2 }, "2026-12-02", "b");
    expect(all).toHaveLength(1);
    expect(all[0]?.payload).toBe(2);
    expect(all[0]?.everyDays).toBeUndefined();
    all = touchTemplate(all, "b", "2026-12-09");
    expect(all[0]?.lastUsed).toBe("2026-12-09");
    expect(removeTemplate(all, "b")).toEqual([]);
  });
  it("ignores an empty name and broken storage", () => {
    expect(addTemplate([], { kind: "journal", name: "  ", payload: 1 }, "2026-12-01", "a")).toEqual([]);
    expect(parseTemplates("{nope")).toEqual([]);
    expect(parseTemplates('[{"id":1}]')).toEqual([]);
  });
});
