/**
 * Where the per-device preferences of the settings screen change behaviour outside a single form:
 * the Excel decimal separator, the short Jalali year and the look colours (Tahesab TSETTINGS / THELPSETUP).
 */
import { useEffect } from "react";
import { getDevicePref, useDevicePref } from "./device-prefs";

/** Preference names read here; the settings screen writes the same names. */
export const EFFECT_PREF = {
  excelDecimal: "setup.excelDecimal",
  fullYear: "setup.fullYear",
  bgImage: "look.bgImage",
  bgColor: "look.bgColor",
  inputColor: "look.inputColor",
  inputFocusColor: "look.inputFocusColor",
  rowColor: "look.rowColor",
} as const;

export const LOOK_DEFAULT = { bg: "#ffffff", input: "#ffffff", focus: "#fff7d6", row: "#dbeafe" } as const;

/** A plain decimal cell ("12.50", "1,234.5") gets the chosen separator; any other text stays as it is. */
export function excelDecimalCell(text: string, separator: string): string {
  if (separator === "." || !/^-?\d[\d,]*\.\d+$/.test(text)) return text;
  const at = text.lastIndexOf(".");
  return text.slice(0, at) + separator + text.slice(at + 1);
}

/** Applies the device's «decimal separator in Excel» choice to every cell of an export. */
export function withExcelDecimal(rows: readonly (readonly string[])[]): string[][] {
  const separator = getDevicePref<string>(EFFECT_PREF.excelDecimal, ".");
  return rows.map((row) => row.map((cell) => excelDecimalCell(cell, separator)));
}

/** `1405/10/02` -> `05/10/02` when the device shows short years (a Jalali year only; the field reads both). */
export function shortYear(display: string): string {
  return display.replace(/^([0-9۰-۹٠-٩]{2})([0-9۰-۹٠-٩]{2})(?=\/)/, "$2");
}
export function wantsFullYear(): boolean {
  return getDevicePref<boolean>(EFFECT_PREF.fullYear, true);
}

/** CSS custom properties for the colours the person changed; a colour left at its default is not set. */
export function lookVars(read: (name: string, fallback: string) => string): Record<string, string> {
  const out: Record<string, string> = {};
  const pick = (key: string, name: string, fallback: string) => {
    const v = read(name, fallback);
    if (/^#[0-9a-fA-F]{6}$/.test(v) && v.toLowerCase() !== fallback) out[key] = v;
  };
  pick("--pref-bg", EFFECT_PREF.bgColor, LOOK_DEFAULT.bg);
  pick("--pref-input-bg", EFFECT_PREF.inputColor, LOOK_DEFAULT.input);
  pick("--pref-focus-bg", EFFECT_PREF.inputFocusColor, LOOK_DEFAULT.focus);
  pick("--pref-row-bg", EFFECT_PREF.rowColor, LOOK_DEFAULT.row);
  const image = read(EFFECT_PREF.bgImage, "").trim();
  if (/^(https?:\/\/|data:image\/)[^\s"')]+$/i.test(image)) out["--pref-bg-image"] = `url("${image}")`;
  return out;
}

const FLAGS: Record<string, string> = {
  "--pref-bg": "data-pref-bg",
  "--pref-input-bg": "data-pref-input",
  "--pref-focus-bg": "data-pref-focus",
  "--pref-row-bg": "data-pref-row",
  "--pref-bg-image": "data-pref-image",
};

/** Writes the look variables on the root element; globals.css reads them through the `data-pref-*` flags. */
export function applyLookPrefs(root: HTMLElement = document.documentElement): void {
  const vars = lookVars((n, f) => getDevicePref<string>(n, f));
  for (const [name, flag] of Object.entries(FLAGS)) {
    const value = vars[name];
    if (value) {
      root.style.setProperty(name, value);
      root.setAttribute(flag, "");
    } else {
      root.style.removeProperty(name);
      root.removeAttribute(flag);
    }
  }
}

/** Keeps the root element in step with the look preferences while the app is open. */
export function useLookPrefs(): void {
  const [a] = useDevicePref<string>(EFFECT_PREF.bgColor, LOOK_DEFAULT.bg);
  const [b] = useDevicePref<string>(EFFECT_PREF.inputColor, LOOK_DEFAULT.input);
  const [c] = useDevicePref<string>(EFFECT_PREF.inputFocusColor, LOOK_DEFAULT.focus);
  const [d] = useDevicePref<string>(EFFECT_PREF.rowColor, LOOK_DEFAULT.row);
  const [e] = useDevicePref<string>(EFFECT_PREF.bgImage, "");
  useEffect(() => {
    applyLookPrefs();
  }, [a, b, c, d, e]);
}
