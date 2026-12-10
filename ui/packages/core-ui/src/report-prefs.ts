import { createViewStore, EMPTY_VIEW_PREFS, type ViewPrefs } from "@sotun/kit";
import { useSyncExternalStore } from "react";

export { sameView } from "@sotun/kit";
export type ReportPrefs = ViewPrefs;

const store = createViewStore("sarbast.reports");

/** Favourite, recent and saved reports of this device. */
export function useReportPrefs(): ReportPrefs {
  return useSyncExternalStore(store.subscribe, store.read, () => EMPTY_VIEW_PREFS);
}

export const { toggleFavourite, addRecent, toggleSaved: toggleSavedView } = store;
