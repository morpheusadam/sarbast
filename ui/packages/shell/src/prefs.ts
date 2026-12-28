import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type Theme = "light" | "dark" | "hc";
export type Density = "comfortable" | "compact";
export type TextSize = "normal" | "large" | "xlarge";

interface PrefsState {
  theme: Theme;
  density: Density;
  textSize: TextSize;
  railExpanded: boolean;
  /** Main-window background picture (small data URL, this device only). Empty = none. */
  backgroundImage: string;
  setBackgroundImage: (dataUrl: string) => void;
  /** Sidebar sections the user folded away. */
  closedGroups: string[];
  toggleGroup: (id: string) => void;
  /** Optional modules switched off on this device (edition switch). */
  disabledModules: string[];
  /** Update version whose banner the user dismissed. */
  dismissedUpdate: string;
  setModuleEnabled: (id: string, on: boolean) => void;
  /** Company edition profile (general | inventory | gold ...), cached from the server; empty = not known yet. */
  editionProfile: string;
  setEditionProfile: (id: string) => void;
  dismissUpdate: (version: string) => void;
  /** Newest changelog entry the user has seen (D22 "what changed" panel). */
  seenChangelog: string;
  markChangelogSeen: (id: string) => void;
  /** Classic layout (D22): keeps the arrangement of earlier releases for screens that were moved since. */
  classicLayout: boolean;
  setClassicLayout: (on: boolean) => void;
  setTheme: (theme: Theme) => void;
  setDensity: (density: Density) => void;
  setTextSize: (textSize: TextSize) => void;
  toggleRail: () => void;
}

/** Storage that never throws (private mode, blocked site data). */
const safeStorage = createJSONStorage(() => ({
  getItem: (key: string) => {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string) => {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
  removeItem: (key: string) => {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      /* ignore */
    }
  },
}));

/** Display preferences of this device (theme, density, rail). Language and digits live in @sarbast/i18n. */
export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      theme: "light",
      density: "compact",
      textSize: "normal",
      railExpanded: true,
      backgroundImage: "",
      setBackgroundImage: (backgroundImage) => set({ backgroundImage }),
      closedGroups: [],
      toggleGroup: (id) =>
        set((s) => ({
          closedGroups: s.closedGroups.includes(id) ? s.closedGroups.filter((g) => g !== id) : [...s.closedGroups, id],
        })),
      disabledModules: [],
      dismissedUpdate: "",
      editionProfile: "",
      setEditionProfile: (editionProfile) => set({ editionProfile }),
      setModuleEnabled: (id, on) =>
        set((s) => ({
          disabledModules: on ? s.disabledModules.filter((m) => m !== id) : [...new Set([...s.disabledModules, id])],
        })),
      dismissUpdate: (version) => set({ dismissedUpdate: version }),
      seenChangelog: "",
      markChangelogSeen: (seenChangelog) => set({ seenChangelog }),
      classicLayout: false,
      setClassicLayout: (classicLayout) => set({ classicLayout }),
      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      setTextSize: (textSize) => set({ textSize }),
      toggleRail: () => set((s) => ({ railExpanded: !s.railExpanded })),
    }),
    {
      name: "sarbast.prefs",
      storage: safeStorage,
      partialize: (s) => ({
        theme: s.theme,
        density: s.density,
        textSize: s.textSize,
        railExpanded: s.railExpanded,
        backgroundImage: s.backgroundImage,
        closedGroups: s.closedGroups,
        disabledModules: s.disabledModules,
        dismissedUpdate: s.dismissedUpdate,
        seenChangelog: s.seenChangelog,
        classicLayout: s.classicLayout,
        editionProfile: s.editionProfile,
      }),
    },
  ),
);
