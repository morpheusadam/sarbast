import { describe, expect, it } from "vitest";
import { GOLD_PREF } from "./gold-prefs";

describe("gold preferences", () => {
  it("keeps gold names under the gold. prefix and unique", () => {
    const names = Object.values(GOLD_PREF);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(n.startsWith("gold.")).toBe(true);
  });
});
