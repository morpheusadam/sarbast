import { KEYS } from "@sarbast/ui-kit";
import { create } from "zustand";

export type Overlay =
  | "palette"
  | "assistant"
  | "help"
  | "calculator"
  | "reference"
  | "about"
  | "whats-new"
  | "update"
  | null;

interface OverlayState {
  open: Overlay;
  show: (overlay: Exclude<Overlay, null>) => void;
  close: () => void;
}

/** Which global overlay (command palette, assistant, help, calculator) is open; only one at a time. */
export const useOverlay = create<OverlayState>()((set) => ({
  open: null,
  show: (open) => set({ open }),
  close: () => set({ open: null }),
}));

export const SHORTCUTS = {
  palette: KEYS.palette.label,
  assistant: KEYS.assistant.label,
  calculator: KEYS.calculator.label,
  referencePane: KEYS.referencePane.label,
  help: KEYS.help.label,
  shortcuts: KEYS.shortcuts.label,
  newRecord: KEYS.newRecord.label,
  filter: KEYS.filter.label,
  close: KEYS.close.label,
  find: KEYS.find.label,
  settle: KEYS.settle.label,
  complete: KEYS.complete.label,
  party: KEYS.party.label,
  newLine: KEYS.newLine.label,
  copyLine: KEYS.copyLine.label,
  removeLine: KEYS.removeLine.label,
  save: KEYS.save.label,
  post: KEYS.post.label,
  print: KEYS.print.label,
} as const;
