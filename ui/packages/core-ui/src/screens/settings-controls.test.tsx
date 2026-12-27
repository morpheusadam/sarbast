import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { isMessageKey } from "@sarbast/i18n";
import {
  AlertPrefsSection,
  InputPrefsSection,
  LookPrefsSection,
  OwnerPrefsSection,
  PreferencesSection,
  PrintPrefsSection,
  ScanPrefsSection,
  SetupPrefsSection,
  SheetPrefsSection,
} from "./settings-prefs";
import { MAX_CONTROLS_PER_SECTION, PREF_REGISTRY, coreSearchRows } from "./settings-registry";
import { SEARCH_KEYS } from "./settings";
import { SETTINGS_GROUPS } from "./settings-registry";

afterEach(cleanup);

const SECTIONS = {
  preferences: PreferencesSection,
  setupprefs: SetupPrefsSection,
  alertprefs: AlertPrefsSection,
  printprefs: PrintPrefsSection,
  lookprefs: LookPrefsSection,
  inputprefs: InputPrefsSection,
  sheetprefs: SheetPrefsSection,
  scanprefs: ScanPrefsSection,
  ownerprefs: OwnerPrefsSection,
} as const;

describe("settings controls against the real screens (A43)", () => {
  for (const [id, Section] of Object.entries(SECTIONS)) {
    it(`${id}: shows at most ${MAX_CONTROLS_PER_SECTION} controls and each one is in the search registry`, () => {
      const { container } = render(<Section />);
      const shown = [...container.querySelectorAll("[data-pref]")].map((e) => e.getAttribute("data-pref") ?? "");
      expect(shown.length, `${id} renders ${shown.length} controls`).toBeLessThanOrEqual(MAX_CONTROLS_PER_SECTION);
      for (const anchor of shown)
        expect(
          (PREF_REGISTRY as Record<string, { section: string } | undefined>)[anchor]?.section,
          `${anchor} is registered for ${id}`,
        ).toBe(id);
    });
  }

  it("every searchable (visible) registry row of a pref section is drawn by that section", () => {
    for (const [id, Section] of Object.entries(SECTIONS)) {
      const { container, unmount } = render(<Section />);
      const shown = new Set([...container.querySelectorAll("[data-pref]")].map((e) => e.getAttribute("data-pref")));
      unmount();
      const wanted = coreSearchRows()
        .filter((r) => r.section === id)
        .map((r) => r.anchor);
      // Controls inside a closed optional block (sheet "more") only render when the feature is on.
      if (id === "sheetprefs") continue;
      for (const a of wanted) expect(shown.has(a), `${id}: ${a} is searchable but not drawn`).toBe(true);
    }
  });
});

describe("settings search keys (A44)", () => {
  it("uses only real message keys", () => {
    for (const [section, keys] of Object.entries(SEARCH_KEYS))
      for (const k of keys) expect(isMessageKey(k), `${section}: ${k}`).toBe(true);
  });

  it("gives every section some searchable text: hand keys or registry rows", () => {
    const reg = new Set(coreSearchRows().map((r) => r.section));
    for (const id of SETTINGS_GROUPS.flatMap((g) => g.sections)) {
      if (id === "essentials" || id === "modules") continue;
      const n = (SEARCH_KEYS[id as keyof typeof SEARCH_KEYS]?.length ?? 0) + (reg.has(id) ? 1 : 0);
      expect(n, `${id} has no search text`).toBeGreaterThan(0);
    }
  });

  it("registry rows cover every pref section (gold and module prefs register through their page)", () => {
    const sections = new Set(Object.values(PREF_REGISTRY).map((r) => r.section));
    for (const id of Object.keys(SECTIONS)) expect(sections.has(id), id).toBe(true);
  });
});
