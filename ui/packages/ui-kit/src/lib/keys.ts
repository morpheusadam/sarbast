/**
 * The one key map of the app (UX reference pick, section 2). Keys are matched
 * by physical `code`, so they work with any keyboard layout. A screen must not
 * give one of these a different meaning.
 */
import { type KeyBinding, type KeyEventLike, matchBinding } from "@sotun/kit";

export { isTypingTarget, type KeyBinding } from "@sotun/kit";

export const KEYS = {
  help: { code: "F1", label: "F1" },
  find: { code: "F2", label: "F2" },
  party: { code: "F3", label: "F3" },
  calculator: { code: "F4", label: "F4" },
  tradeIn: { code: "F5", label: "F5" },
  rates: { code: "F6", label: "F6" },
  hold: { code: "F7", label: "F7" },
  recall: { code: "F8", label: "F8" },
  display: { code: "F11", label: "F11" },
  reprint: { code: "F12", label: "F12" },
  settle: { code: "F9", label: "F9" },
  complete: { code: "F10", label: "F10" },
  palette: { code: "KeyK", mod: true, label: "Ctrl K" },
  assistant: { code: "KeyJ", mod: true, label: "Ctrl J" },
  save: { code: "KeyS", mod: true, label: "Ctrl S" },
  post: { code: "Enter", mod: true, label: "Ctrl Enter" },
  print: { code: "KeyP", mod: true, label: "Ctrl P" },
  newRecord: { code: "KeyN", alt: true, label: "Alt N" },
  newLine: { code: "Insert", label: "Insert" },
  copyLine: { code: "KeyD", mod: true, label: "Ctrl D" },
  removeLine: { code: "Delete", mod: true, label: "Ctrl Del" },
  filter: { code: "Slash", label: "/" },
  shortcuts: { code: "Slash", shift: true, label: "?" },
  quickSale: { code: "Digit1", label: "1" },
  quickPurchase: { code: "Digit2", label: "2" },
  quickReceive: { code: "Digit3", label: "3" },
  quickPay: { code: "Digit4", label: "4" },
  close: { code: "Escape", label: "Esc" },
} as const satisfies Record<string, KeyBinding>;

export type KeyId = keyof typeof KEYS;

export function matchKey(event: KeyEventLike, id: KeyId): boolean {
  return matchBinding(event, KEYS[id]);
}
