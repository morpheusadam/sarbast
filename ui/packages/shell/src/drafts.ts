import { create } from "zustand";

/** Open-draft tabs (desktop). Memory only: money documents are never left in browser storage. */
export const MAX_DRAFTS = 8;

export interface DraftTab {
  path: string;
  titleKey: string;
  label?: string;
  dirty: boolean;
  values: Record<string, unknown>;
}

interface DraftState {
  tabs: DraftTab[];
  open: (path: string, titleKey: string) => void;
  setValue: (path: string, field: string, value: unknown) => void;
  setLabel: (path: string, label: string) => void;
  close: (path: string) => void;
}

const patch = (tabs: DraftTab[], path: string, change: (tab: DraftTab) => Partial<DraftTab>) =>
  tabs.map((tab) => (tab.path === path ? { ...tab, ...change(tab) } : tab));

export const useDrafts = create<DraftState>()((set) => ({
  tabs: [],
  open: (path, titleKey) =>
    set((s) => {
      if (s.tabs.some((tab) => tab.path === path)) return s;
      let tabs = s.tabs;
      if (tabs.length >= MAX_DRAFTS) {
        const clean = tabs.find((tab) => !tab.dirty);
        // Nothing may be thrown away silently: when all are unsaved the new screen gets no tab.
        if (!clean) return s;
        tabs = tabs.filter((tab) => tab !== clean);
      }
      return { tabs: [...tabs, { path, titleKey, dirty: false, values: {} }] };
    }),
  setValue: (path, field, value) =>
    set((s) => ({
      tabs: patch(s.tabs, path, (tab) => ({ dirty: true, values: { ...tab.values, [field]: value } })),
    })),
  setLabel: (path, label) => set((s) => ({ tabs: patch(s.tabs, path, () => ({ label })) })),
  close: (path) => set((s) => ({ tabs: s.tabs.filter((tab) => tab.path !== path) })),
}));
