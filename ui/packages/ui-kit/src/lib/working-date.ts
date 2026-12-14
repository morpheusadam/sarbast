import { useSyncExternalStore } from "react";

const KEY = "sarbast.working-date";
const listeners = new Set<() => void>();
let current: string | null = null;
let loaded = false;

/** True for a real calendar date written YYYY-MM-DD. */
export function isRealIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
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
