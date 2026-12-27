/** Smart defaults: the last value a user picked per context (party, account, karat), kept on this device. */
import { useCallback, useState } from "react";

const PREFIX = "sarbast.pref.last.";
const memory = new Map<string, string>();

export function readLast(key: string): string {
  const hit = memory.get(key);
  if (hit !== undefined) return hit;
  try {
    return globalThis.localStorage?.getItem(PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

export function writeLast(key: string, value: string): void {
  if (!value) return;
  memory.set(key, value);
  try {
    globalThis.localStorage?.setItem(PREFIX + key, value);
  } catch {
    /* private mode: the in-memory copy still serves this session */
  }
}

/** The remembered value when it is still one of `valid`, else `fallback`. */
export function lastOr(key: string, valid: readonly string[], fallback: string): string {
  const v = readLast(key);
  return v && valid.includes(v) ? v : fallback;
}

/**
 * G-C6: a controlled value that starts from the last one used for `key` (still valid) and remembers every pick.
 * `useLastUsed("voucher.cashbox", cashboxIds, firstId)` returns `[value, setValue]`; call `setValue` on pick.
 */
export function useLastUsed(key: string, valid: readonly string[], fallback: string): [string, (v: string) => void] {
  const [picked, setPicked] = useState<string | null>(null);
  const value = picked !== null && valid.includes(picked) ? picked : lastOr(key, valid, fallback);
  const set = useCallback(
    (v: string) => {
      setPicked(v);
      writeLast(key, v);
    },
    [key],
  );
  return [value, set];
}

export function clearLast(): void {
  memory.clear();
  try {
    for (const k of Object.keys(globalThis.localStorage ?? {}))
      if (k.startsWith(PREFIX)) globalThis.localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}
