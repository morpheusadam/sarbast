/**
 * What is waiting for the smart box (a dropped or pasted picture, a scanned code) and for the forms it
 * opens (a prefilled invoice with the photo it came from). Kept in memory only: a reload forgets it.
 */
import type { Invoice } from "@sarbast/client-core";
import { useSyncExternalStore } from "react";

export interface Intake {
  image?: File;
  scan?: string;
}

export interface Prefill {
  source: Invoice;
  /** The photo of the paper the invoice is typed from: shown beside the form and attached to it. */
  photo?: File;
  /** When and how it was paid, as said in the sentence. */
  said?: { date?: string; method?: "cash" | "card" | "bank"; accountId?: string };
}

let intake: Intake | null = null;
const listeners = new Set<() => void>();
const prefills = new Map<string, Prefill>();
let serial = 0;

export function setIntake(next: Intake | null): void {
  intake = next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useIntake(): Intake | null {
  return useSyncExternalStore(subscribe, () => intake);
}

/** Keeps a prefilled form under a key the address can carry. */
export function keepPrefill(prefill: Prefill): string {
  const key = `${Date.now()}-${++serial}`;
  prefills.set(key, prefill);
  return key;
}

export const prefillOf = (key: string): Prefill | undefined => prefills.get(key);

let scanners = 0;

/** A screen with its own barcode box takes the scans while it is open. Returns the release. */
export function claimScans(): () => void {
  scanners += 1;
  return () => {
    scanners -= 1;
  };
}

export const scansClaimed = (): boolean => scanners > 0;
