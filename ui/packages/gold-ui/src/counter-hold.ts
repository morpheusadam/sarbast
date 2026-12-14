import type { Extra, Trade } from "./counter-math";

/** A parked basket. Kept on this device only (no backend capability yet). */
export interface Held {
  id: string;
  at: number;
  party: string;
  lines: { tagId: string; name: string; discount: string; profit?: string }[];
  trades: Trade[];
  extras?: Extra[];
}

const KEY = "sarbast.gold.held";

export function readHeld(): Held[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Held[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function writeHeld(list: readonly Held[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage unavailable: the basket stays in memory only
  }
}
