import { describe, expect, it } from "vitest";
import { carriedCount, closingKeyAction, closingProblem, defaultClosing, normalizeClosing } from "./closing-options";

describe("closing options", () => {
  it("starts with everything carried and nothing destructive", () => {
    const o = defaultClosing("2026-11-30");
    expect(o.scope).toBe("all");
    expect(carriedCount(o)).toBe(11);
    expect(o.archive_parties_no_carry).toBe(false);
  });

  it("turns the balance carry off when parties are archived without carry", () => {
    const o = normalizeClosing({ ...defaultClosing("2026-11-30"), archive_parties_no_carry: true });
    expect(o.carry.party_balances).toBe(false);
    expect(o.carry.silver).toBe(true);
  });

  it("tag-only scope carries only the tag stock and drops the other archives", () => {
    const o = normalizeClosing({
      ...defaultClosing("2026-11-30"),
      scope: "tags_only",
      archive_activity_log: true,
      archive_parties_no_carry: true,
    });
    expect(carriedCount(o)).toBe(1);
    expect(o.carry.tags).toBe(true);
    expect(o.archive_activity_log).toBe(false);
    expect(o.archive_parties_no_carry).toBe(false);
  });

  it("needs a cutoff date and something to archive", () => {
    expect(closingProblem(defaultClosing(""))).toBe("gold.closing.cutoff_required");
    expect(closingProblem({ ...defaultClosing("2026-11-30"), archive_documents: false })).toBe(
      "gold.closing.nothing_selected",
    );
    expect(closingProblem(defaultClosing("2026-11-30"))).toBeNull();
  });

  it("maps F6 to apply and Escape to exit", () => {
    expect(closingKeyAction("F6")).toBe("apply");
    expect(closingKeyAction("Escape")).toBe("exit");
    expect(closingKeyAction("a")).toBeNull();
  });
});
