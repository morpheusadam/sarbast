import { describe, expect, it } from "vitest";
import { PREF, PREF_LABEL_KEYS } from "./settings-prefs";

describe("general preferences", () => {
  it("has unique device-preference names", () => {
    const names = Object.values(PREF);
    expect(new Set(names).size).toBe(names.length);
  });

  it("lists each caption key once, under the core.prefs or core.scan.pref namespace", () => {
    expect(new Set(PREF_LABEL_KEYS).size).toBe(PREF_LABEL_KEYS.length);
    for (const key of PREF_LABEL_KEYS)
      expect(key.startsWith("core.prefs.") || key.startsWith("core.scan.pref.")).toBe(true);
  });
});
