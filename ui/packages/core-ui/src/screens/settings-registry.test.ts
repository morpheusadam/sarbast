import { describe, expect, it } from "vitest";
import { isMessageKey } from "@sarbast/i18n";
import { PARTY_SEARCH_PREF, SCAN_PREF, SHEET_PREF } from "@sarbast/ui-kit";
import { EXAMPLE_HINTS_PREF } from "@sarbast/ui-kit";
import { LIVE_RATES_PREF } from "../home/live-rates";
import { VOICE_PREF } from "../voice/voice-entry";
import { PREF } from "./settings-prefs";
import {
  ESSENTIALS,
  MAX_CONTROLS_PER_SECTION,
  PREF_REGISTRY,
  SETTINGS_GROUPS,
  controlCounts,
  coreSearchRows,
  groupOf,
} from "./settings-registry";
import { CORE_SECTION_IDS, LEGACY_SECTION_IDS, resolveSection } from "./settings-routes";

const ALL_KEYS = [
  ...Object.values(PREF),
  ...Object.values(SHEET_PREF),
  ...Object.values(PARTY_SEARCH_PREF),
  ...Object.values(SCAN_PREF),
  VOICE_PREF,
  EXAMPLE_HINTS_PREF,
  LIVE_RATES_PREF,
];

describe("settings registry", () => {
  it("has a search row for every pref key and nothing else", () => {
    expect(Object.keys(PREF_REGISTRY).sort()).toEqual([...ALL_KEYS].sort());
  });

  it("uses real message keys and known sections", () => {
    for (const [anchor, r] of Object.entries(PREF_REGISTRY)) {
      expect(isMessageKey(r.labelKey), `${anchor}: ${r.labelKey}`).toBe(true);
      expect(CORE_SECTION_IDS.includes(r.section) || r.section === "company" || r.section === "market", anchor).toBe(
        true,
      );
    }
  });

  it("shows at most 8 controls per preference section", () => {
    for (const [section, n] of Object.entries(controlCounts())) {
      if (
        [
          "preferences",
          "setupprefs",
          "alertprefs",
          "printprefs",
          "lookprefs",
          "inputprefs",
          "sheetprefs",
          "scanprefs",
          "ownerprefs",
        ].includes(section)
      ) {
        expect(n, section).toBeLessThanOrEqual(MAX_CONTROLS_PER_SECTION);
      }
    }
  });

  it("hides the duplicate controls from search", () => {
    const anchors = coreSearchRows().map((r) => r.anchor);
    for (const dup of [PREF.negativeStock, PREF.ownerAddress, PREF.ownerCity, PREF.ownerPhone])
      expect(anchors).not.toContain(dup);
  });

  it("puts every section in exactly one group", () => {
    const all = SETTINGS_GROUPS.flatMap((g) => g.sections);
    expect(new Set(all).size).toBe(all.length);
    expect(groupOf("backup")).toBe("advanced");
    expect(groupOf("print")).toBe("print");
  });

  it("points essentials at known sections and message keys", () => {
    expect(ESSENTIALS.length).toBeGreaterThanOrEqual(8);
    for (const e of ESSENTIALS) {
      expect(CORE_SECTION_IDS).toContain(e.section);
      expect(isMessageKey(e.labelKey)).toBe(true);
    }
  });
});

describe("settings routes", () => {
  it("keeps every old section id opening a page", () => {
    for (const id of LEGACY_SECTION_IDS) expect(resolveSection(id), id).toBe(id);
  });

  it("redirects former names and rejects unknown ids", () => {
    expect(resolveSection("owner")).toBe("ownerprefs");
    expect(resolveSection("nope")).toBeNull();
  });
});
