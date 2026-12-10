import { useSyncExternalStore } from "react";

/** A report with the filters it was saved with. */
export interface SavedView {
  report: string;
  search: Record<string, string>;
}

export interface ReportPrefs {
  favourites: string[];
  recent: string[];
  saved: SavedView[];
}

const KEY = "sarbast.reports";
const EMPTY: ReportPrefs = { favourites: [], recent: [], saved: [] };
const listeners = new Set<() => void>();
let cache: ReportPrefs | undefined;

function read(): ReportPrefs {
  if (cache) return cache;
  try {
    cache = { ...EMPTY, ...(JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}") as Partial<ReportPrefs>) };
  } catch {
    cache = EMPTY;
  }
  return cache;
}

function write(next: ReportPrefs) {
  cache = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: kept until reload */
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Favourite, recent and saved reports of this device. */
export function useReportPrefs(): ReportPrefs {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function toggleFavourite(id: string) {
  const p = read();
  const on = p.favourites.includes(id);
  write({ ...p, favourites: on ? p.favourites.filter((x) => x !== id) : [...p.favourites, id] });
}

export function addRecent(id: string) {
  const p = read();
  write({ ...p, recent: [id, ...p.recent.filter((x) => x !== id)].slice(0, 8) });
}

export function sameView(a: SavedView, b: SavedView): boolean {
  const key = (v: SavedView) => JSON.stringify([v.report, Object.entries(v.search).sort()]);
  return key(a) === key(b);
}

export function toggleSavedView(view: SavedView) {
  const p = read();
  const rest = p.saved.filter((v) => !sameView(v, view));
  write({ ...p, saved: rest.length === p.saved.length ? [view, ...p.saved] : rest });
}
