import { ESSENTIALS_SECTION, SETTINGS_GROUPS } from "./settings-registry";

/** Section ids the settings URL has used so far; every one must keep opening a page. */
export const LEGACY_SECTION_IDS = [
  "company",
  "country",
  "rates",
  "market",
  "numbering",
  "print",
  "users",
  "account",
  "devices",
  "backup",
  "attachments",
  "companies",
  "appearance",
  "preferences",
  "lists",
  "modules",
  "ai",
] as const;

/** Short or former names that point at a section of the regrouped settings. */
export const LEGACY_SECTION_REDIRECT: Readonly<Record<string, string>> = {
  prefs: "preferences",
  general: "preferences",
  owner: "ownerprefs",
  look: "lookprefs",
  scan: "scanprefs",
  sheet: "sheetprefs",
  voice: "sheetprefs",
  "party-search": "inputprefs",
  alerts: "alertprefs",
  setup: "setupprefs",
  printing: "printprefs",
};

/** Every section id the screen renders itself (module pages are added by the screen). */
export const CORE_SECTION_IDS: readonly string[] = [ESSENTIALS_SECTION, ...SETTINGS_GROUPS.flatMap((g) => g.sections)];

/** The section a URL id opens: itself when known, its redirect target otherwise, or null for an unknown id. */
export function resolveSection(
  id: string,
  known: (id: string) => boolean = (s) => CORE_SECTION_IDS.includes(s),
): string | null {
  if (known(id)) return id;
  const target = LEGACY_SECTION_REDIRECT[id];
  return target && known(target) ? target : null;
}
