import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { isMessageKey } from "@sarbast/i18n";
import { GOLD_SEARCH_KEYS, GoldPrefsPage } from "./gold-prefs";

afterEach(cleanup);

describe("gold preference search (A44)", () => {
  it("has a search row for every control the page draws, and each is a real message", () => {
    const { container } = render(<GoldPrefsPage />);
    const drawn = [...container.querySelectorAll("[data-pref]")].map((e) => e.getAttribute("data-pref")).sort();
    expect(GOLD_SEARCH_KEYS.map((r) => r.anchor).sort()).toEqual(drawn);
    for (const r of GOLD_SEARCH_KEYS) expect(isMessageKey(r.labelKey), r.labelKey).toBe(true);
  });
});
