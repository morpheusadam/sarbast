import { useSyncExternalStore } from "react";

const KEY = "sarbast.working-date";
const listeners = new Set<() => void>();
let current: string | null = null;
let loaded = false;

/** True for a real calendar date written YYYY-MM-DD. */
export function isRealIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, day] = value.split("-").map(Number) as [number, number, number];
  const d = new Date(Date.UTC(y, m - 1, day, 12));
  return d.getUTCFullYear() === y && d.getUTCMonth() === m - 1 && d.getUTCDate() === day;
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const saved = globalThis.sessionStorage?.getItem(KEY) ?? null;
    if (saved && isRealIsoDate(saved)) current = saved;
  } catch {
    // storage can be blocked; the date then lives in memory only
  }
}

/** The date chosen for this session as the default for new documents, or null when none is set. */
export function getWorkingDate(): string | null {
  load();
  return current;
}

/** Sets (or, with null or an invalid value, clears) the session working date. */
export function setWorkingDate(iso: string | null): void {
  load();
  current = iso && isRealIsoDate(iso) ? iso : null;
  try {
    if (current) globalThis.sessionStorage?.setItem(KEY, current);
    else globalThis.sessionStorage?.removeItem(KEY);
  } catch {
    // ignore blocked storage
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useWorkingDate(): string | null {
  return useSyncExternalStore(subscribe, getWorkingDate, () => null);
}
