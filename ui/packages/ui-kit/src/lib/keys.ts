/**
 * The one key map of the app (UX reference pick, section 2). Keys are matched
 * by physical `code`, so they work with any keyboard layout. A screen must not
 * give one of these a different meaning.
 */
import { devicePref, type KeyBinding, type KeyEventLike, matchBinding, sameBinding } from "@sotun/kit";

export { isTypingTarget, type KeyBinding } from "@sotun/kit";

export const KEYS = {
  help: { code: "F1", label: "F1" },
  find: { code: "F2", label: "F2" },
  party: { code: "F3", label: "F3" },
  calculator: { code: "F4", label: "F4" },
  referencePane: { code: "Period", mod: true, label: "Ctrl ." },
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

/** Keys the user may change (TP-185). The rest stay fixed because screens depend on them. */
export const CUSTOM_KEYS = ["palette", "assistant", "calculator", "newRecord"] as const satisfies readonly KeyId[];
export type CustomKeyId = (typeof CUSTOM_KEYS)[number];

const pref = devicePref<Partial<Record<CustomKeyId, KeyBinding>>>("sarbast.keys");
let overrides: Partial<Record<CustomKeyId, KeyBinding>> = pref.read({});
const listeners = new Set<() => void>();

export function bindingOf(id: KeyId): KeyBinding {
  return overrides[id as CustomKeyId] ?? KEYS[id];
}
export function keyLabel(id: KeyId): string {
  return bindingOf(id).label;
}
export function matchKey(event: KeyEventLike, id: KeyId): boolean {
  return matchBinding(event, bindingOf(id));
}
/** Which other action already uses this key (fixed or changed), or null. */
export function keyTakenBy(id: KeyId, binding: KeyBinding): KeyId | null {
  for (const other of Object.keys(KEYS) as KeyId[]) {
    if (other !== id && sameBinding(bindingOf(other), binding)) return other;
  }
  return null;
}
/** Sets or (with null) resets one changeable key and tells subscribers. */
export function setKeyBinding(id: CustomKeyId, binding: KeyBinding | null): void {
  const next = { ...overrides };
  if (binding) next[id] = binding;
  else delete next[id];
  overrides = next;
  pref.write(next);
  for (const fn of listeners) fn();
}
export function subscribeKeys(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function keysSnapshot(): unknown {
  return overrides;
}
