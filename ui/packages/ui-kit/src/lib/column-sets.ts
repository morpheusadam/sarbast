import { useSyncExternalStore } from "react";

/** Hidden columns the company chose per list (TP-054); a device's own choice still wins. */
export type ColumnSets = Record<string, string[]>;
let sets: ColumnSets = {};
let sharer: ((key: string, hidden: string[] | null) => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const fn of listeners) fn();
};
function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function setColumnSets(next: ColumnSets): void {
  sets = next;
  emit();
}
/** Wired by the app: saves (or with `null` clears) the company set of one list. */
export function setColumnSharer(fn: ((key: string, hidden: string[] | null) => void) | null): void {
  sharer = fn;
  emit();
}
export function useCompanyColumns(key: string | undefined): string[] | undefined {
  return useSyncExternalStore(subscribe, () => (key ? sets[key] : undefined));
}
export function useCanShareColumns(): boolean {
  return useSyncExternalStore(subscribe, () => sharer !== null);
}
export function shareColumns(key: string, hidden: string[] | null): void {
  sharer?.(key, hidden);
}
