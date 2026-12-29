/**
 * Per-device preferences (the Tahesab "تنظيمات" check boxes and numbers that only shape this screen's behaviour).
 * One typed key per preference, kept in localStorage and shared across tabs of the app through a tiny store.
 */
import { useSyncExternalStore } from "react";

type Pref = string | number | boolean;
const PREFIX = "sarbast.pref.";
const cache = new Map<string, Pref>();
const listeners = new Set<() => void>();

/** Reads a preference; a stored value of another type (or a broken one) falls back to the default. */
export function getDevicePref<T extends Pref>(name: string, fallback: T): T {
  if (cache.has(name)) return cache.get(name) as T;
  try {
    const raw = localStorage.getItem(PREFIX + name);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === typeof fallback) {
        cache.set(name, parsed as T);
        return parsed as T;
      }
    }
  } catch {
    // a broken value or no storage: the default
  }
  // never cached: two readers may have different defaults (the edition decides some of them)
  return fallback;
}

export function setDevicePref<T extends Pref>(name: string, value: T): void {
  cache.set(name, value);
  try {
    localStorage.setItem(PREFIX + name, JSON.stringify(value));
  } catch {
    // Private mode or a full disk: the value still holds for this session.
  }
  for (const fn of listeners) fn();
}

/** Forgets the in-memory copies (tests; a storage event from another tab). */
export function resetDevicePrefCache(): void {
  cache.clear();
  for (const fn of listeners) fn();
}

export function useDevicePref<T extends Pref>(name: string, fallback: T): [T, (value: T) => void] {
  const value = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => getDevicePref(name, fallback),
  );
  return [value, (v: T) => setDevicePref(name, v)];
}

/** A whole number typed in a settings box, kept inside [min, max]; anything else gives the fallback. */
export function clampInt(text: string, min: number, max: number, fallback: number): number {
  if (!/^-?\d+$/.test(text.trim())) return fallback;
  return Math.min(max, Math.max(min, Number(text)));
}
