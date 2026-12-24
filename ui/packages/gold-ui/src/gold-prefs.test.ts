import { describe, expect, it } from "vitest";
import { GOLD_PREF, GOLD_SEARCH_KEYS } from "./gold-prefs";
import { isMessageKey } from "@sarbast/i18n";

describe("gold prefs search keys", () => {
  it("cover every gold pref key with a real label", () => {
    expect(GOLD_SEARCH_KEYS.map((r) => r.anchor).sort()).toEqual(Object.values(GOLD_PREF).sort());
    for (const r of GOLD_SEARCH_KEYS) expect(isMessageKey(r.labelKey)).toBe(true);
  });
});
