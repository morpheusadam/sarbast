import { create } from "zustand";

export type Overlay = "palette" | "assistant" | "help" | null;

interface OverlayState {
  open: Overlay;
  show: (overlay: Exclude<Overlay, null>) => void;
  close: () => void;
}

/** Which global overlay (command palette, assistant, help) is open; only one at a time. */
export const useOverlay = create<OverlayState>()((set) => ({
  open: null,
  show: (open) => set({ open }),
  close: () => set({ open: null }),
}));

export const SHORTCUTS = {
  palette: "Ctrl K",
  assistant: "Ctrl J",
  help: "F1",
} as const;
