/**
 * R1 example hints: one device pref (`ui.example_hints`, default ON) decides whether non-numeric inputs show an
 * example text as their placeholder. Inputs pass `example`; the helper returns the placeholder to render.
 */
import { getDevicePref, useDevicePref } from "./device-prefs";

export const EXAMPLE_HINTS_PREF = "ui.example_hints";

/** Pure rule: an explicit placeholder always wins; an example shows only while hints are on. */
export function hintPlaceholder(
  hintsOn: boolean,
  example: string | undefined,
  placeholder: string | undefined,
): string | undefined {
  if (placeholder !== undefined) return placeholder;
  if (!hintsOn || !example) return undefined;
  return example;
}

export function exampleHintsOn(): boolean {
  return getDevicePref<boolean>(EXAMPLE_HINTS_PREF, true);
}

/** Hook form; re-renders every input live when the toggle changes. */
export function useExampleHints(): [boolean, (on: boolean) => void] {
  return useDevicePref<boolean>(EXAMPLE_HINTS_PREF, true);
}
