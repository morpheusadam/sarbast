/**
 * "Spreadsheet-style input" preference group (per device, same store as the other
 * device prefs). Default OFF: with the group off every field behaves exactly as
 * the plain B1 fields do. Each shortcut has its own switch, but none of them works
 * unless the group switch is on.
 */
import { getDevicePref, useDevicePref } from "./device-prefs";
import type { FastOptions } from "./input-expr";

export const SHEET_PREF = {
  enabled: "sheet.enabled",
  zeros: "sheet.zeros",
  formula: "sheet.formula",
  enter: "sheet.enter",
  fillDown: "sheet.fillDown",
  today: "sheet.today",
} as const;

export interface SheetPrefs {
  /** The group switch. */
  on: boolean;
  /** `*` = 000, 5k / 2m / 3b suffixes, 1e3. */
  zeros: boolean;
  /** `=120+30` with a preview. */
  formula: boolean;
  /** Enter in a grid goes to the same column of the next row instead of the next field. */
  enterDown: boolean;
  /** Ctrl+D copies the cell above. */
  fillDown: boolean;
  /** Ctrl+; puts today into a date field. */
  todayKey: boolean;
}

const OFF: SheetPrefs = { on: false, zeros: false, formula: false, enterDown: false, fillDown: false, todayKey: false };

/** The live preferences; every shortcut is false while the group switch is off. */
export function useSheetPrefs(): SheetPrefs {
  const [on] = useDevicePref<boolean>(SHEET_PREF.enabled, false);
  const [zeros] = useDevicePref<boolean>(SHEET_PREF.zeros, true);
  const [formula] = useDevicePref<boolean>(SHEET_PREF.formula, true);
  const [enter] = useDevicePref<string>(SHEET_PREF.enter, "right");
  const [fillDown] = useDevicePref<boolean>(SHEET_PREF.fillDown, true);
  const [today] = useDevicePref<boolean>(SHEET_PREF.today, true);
  if (!on) return OFF;
  return { on, zeros, formula, enterDown: enter === "down", fillDown, todayKey: today };
}

/** Same values outside React (tests, event handlers). */
export function getSheetPrefs(): SheetPrefs {
  if (!getDevicePref<boolean>(SHEET_PREF.enabled, false)) return OFF;
  return {
    on: true,
    zeros: getDevicePref<boolean>(SHEET_PREF.zeros, true),
    formula: getDevicePref<boolean>(SHEET_PREF.formula, true),
    enterDown: getDevicePref<string>(SHEET_PREF.enter, "right") === "down",
    fillDown: getDevicePref<boolean>(SHEET_PREF.fillDown, true),
    todayKey: getDevicePref<boolean>(SHEET_PREF.today, true),
  };
}

/**
 * What kind of number a field holds: money gets zeros + formulas, the others only formulas.
 * "percent" also takes a trailing `%`; "weight" and "ayar" (purity) are plain numbers whose
 * meaning (grams, per mille) stays with the module that owns the field.
 */
export type SheetKind = "money" | "number" | "weight" | "percent" | "ayar";

/** Parser options for a field of this kind, or undefined when nothing is enabled. */
export function fastOptionsFor(prefs: SheetPrefs, kind: SheetKind | undefined): FastOptions | undefined {
  if (!kind || !prefs.on) return undefined;
  const zeros = kind === "money" && prefs.zeros;
  if (!zeros && !prefs.formula) return undefined;
  return { zeros, formula: prefs.formula };
}
