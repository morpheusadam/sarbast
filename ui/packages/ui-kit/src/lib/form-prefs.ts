/** After saving a document: show it ("keep") or open a blank form ("clear"). One choice per device (TP-253). */
import { devicePref } from "@sotun/kit";
import { useSyncExternalStore } from "react";

export type AfterSave = "keep" | "clear";
const pref = devicePref<AfterSave>("sarbast.after_save");
let current: AfterSave = pref.read("keep");
const listeners = new Set<() => void>();

export function getAfterSave(): AfterSave {
  return current;
}
export function setAfterSave(value: AfterSave): void {
  current = value;
  pref.write(value);
  for (const fn of listeners) fn();
}
export function useAfterSave(): AfterSave {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, getAfterSave);
}
