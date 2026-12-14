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

/** The open basket, kept so a reload or crash does not lose the cashier's work. */
export interface Draft extends Omit<Held, "id" | "at"> {
  invDiscount: string;
  taxExempt: boolean;
}

const DRAFT_KEY = "sarbast.gold.counter-draft";

export function readDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    return d && Array.isArray(d.lines) && Array.isArray(d.trades) ? d : null;
  } catch {
    return null;
  }
}

export function writeDraft(draft: Draft | null) {
  try {
    if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    // storage unavailable: the basket stays in memory only
  }
}
