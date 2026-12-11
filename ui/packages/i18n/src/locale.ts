import { useSyncExternalStore } from "react";
import { baseLocale, locales, setLocale as paraglideSetLocale } from "./paraglide/runtime.js";

export type Locale = (typeof locales)[number];
export type Direction = "ltr" | "rtl";

export { baseLocale, locales };

/** v0.1 opens in Persian (Decision-List L03); English is the message source. */
export const defaultLocale: Locale = "fa";

const STORAGE_KEY = "sarbast.locale";
const RTL: ReadonlySet<Locale> = new Set<Locale>(["fa", "ckb", "ar"]);

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

export function dirOf(locale: Locale): Direction {
  return RTL.has(locale) ? "rtl" : "ltr";
}

function readStored(): Locale {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return isLocale(v) ? v : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

let current: Locale = readStored();
paraglideSetLocale(current, { reload: false });
const listeners = new Set<() => void>();

export function getAppLocale(): Locale {
  return current;
}

/**
 * Switch the UI language live (UXR-R27): no reload, no remount. Paraglide's own
 * locale follows, and subscribers re-render with the new strings while component
 * state (open drafts, focus) is kept.
 */
export function setAppLocale(next: Locale): void {
  if (next === current) return;
  current = next;
  paraglideSetLocale(next, { reload: false });
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, next);
  } catch {
    /* storage can be blocked; the choice then lasts for this tab only */
  }
  for (const fn of listeners) fn();
}

export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getAppLocale, getAppLocale);
}
