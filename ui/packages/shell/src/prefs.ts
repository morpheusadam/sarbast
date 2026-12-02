import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type Theme = "light" | "dark" | "hc";
export type Density = "comfortable" | "compact";

interface PrefsState {
  theme: Theme;
  density: Density;
  railExpanded: boolean;
  setTheme: (theme: Theme) => void;
  setDensity: (density: Density) => void;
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
      density: "comfortable",
      railExpanded: true,
      setTheme: (theme) => set({ theme }),
      setDensity: (density) => set({ density }),
      toggleRail: () => set((s) => ({ railExpanded: !s.railExpanded })),
    }),
    {
      name: "sarbast.prefs",
      storage: safeStorage,
      partialize: (s) => ({ theme: s.theme, density: s.density, railExpanded: s.railExpanded }),
    },
  ),
);
