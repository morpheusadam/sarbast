/**
 * The one key map of the app (UX reference pick, section 2). Keys are matched
 * by physical `code`, so they work with any keyboard layout. A screen must not
 * give one of these a different meaning.
 */
export interface KeyBinding {
  code: string;
  mod?: boolean;
  alt?: boolean;
  shift?: boolean;
  /** Printed on buttons and in the shortcut sheet. */
  label: string;
}

export const KEYS = {
  help: { code: "F1", label: "F1" },
  find: { code: "F2", label: "F2" },
  party: { code: "F3", label: "F3" },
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

type KeyEventLike = Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

export function matchKey(event: KeyEventLike, id: KeyId): boolean {
  const key: KeyBinding = KEYS[id];
  return (
    event.code === key.code &&
    (event.ctrlKey || event.metaKey) === Boolean(key.mod) &&
    event.altKey === Boolean(key.alt) &&
    event.shiftKey === Boolean(key.shift)
  );
}

/** True while the user types, so single-character shortcuts must stay quiet. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}
