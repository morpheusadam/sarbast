import { closeTab, type DocTab, openTab, setTabLabel, setTabValue } from "@sotun/kit";
import { create } from "zustand";

/** Open-draft tabs (desktop). Memory only: money documents are never left in browser storage. */
export const MAX_DRAFTS = 8;

export type DraftTab = DocTab;

interface DraftState {
  tabs: DraftTab[];
  open: (path: string, titleKey: string) => void;
  setValue: (path: string, field: string, value: unknown) => void;
  setLabel: (path: string, label: string) => void;
  close: (path: string) => void;
}

export const useDrafts = create<DraftState>()((set) => ({
  tabs: [],
  open: (path, titleKey) =>
    set((s) => {
      const tabs = openTab(s.tabs, path, titleKey, MAX_DRAFTS);
      return tabs === s.tabs ? s : { tabs };
    }),
  setValue: (path, field, value) => set((s) => ({ tabs: setTabValue(s.tabs, path, field, value) })),
  setLabel: (path, label) => set((s) => ({ tabs: setTabLabel(s.tabs, path, label) })),
  close: (path) => set((s) => ({ tabs: closeTab(s.tabs, path) })),
}));
