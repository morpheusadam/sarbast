/**
 * Fast-input barcodes (G4): EAN-13 check digit, weight- or price-embedded codes (prefix 20-29 style, layout from the
 * settings), resolving a scan to an item, and a keyboard-wedge detector. Integer arithmetic on digit strings only.
 */
import { getDevicePref } from "./device-prefs";
import { gramsToQty, SCAN_PREF } from "./weighing";

/** An EAN-13 code: PP + item digits + value digits + check digit (value digits = 10 - item digits). */
export interface ScanLayout {
  prefixFrom: number;
  prefixTo: number;
  itemDigits: number;
  /** What the value digits carry: the weight in grams or the price in minor units. */
  kind: "weight" | "price";
}

export const DEFAULT_LAYOUT: ScanLayout = { prefixFrom: 20, prefixTo: 29, itemDigits: 5, kind: "weight" };

export function loadScanLayout(): ScanLayout {
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(n)));
  const from = clamp(getDevicePref<number>(SCAN_PREF.prefixFrom, DEFAULT_LAYOUT.prefixFrom), 10, 99);
  const to = clamp(getDevicePref<number>(SCAN_PREF.prefixTo, DEFAULT_LAYOUT.prefixTo), from, 99);
  return {
    prefixFrom: from,
    prefixTo: to,
    itemDigits: clamp(getDevicePref<number>(SCAN_PREF.itemDigits, DEFAULT_LAYOUT.itemDigits), 3, 7),
    kind: getDevicePref<string>(SCAN_PREF.valueKind, "weight") === "price" ? "price" : "weight",
  };
}

/** The EAN-13 check digit of the first twelve digits. */
export function ean13Check(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13Check(code.slice(0, 12)) === code[12];
}

export interface Embedded {
  /** Prefix + item digits: what an item stores as its barcode. */
  key: string;
  /** The value digits without leading zeros ("0" when all zero). */
  value: string;
}

/** Splits a weight/price-embedded EAN-13, or null when the code is not one under this layout. */
export function parseEmbedded(code: string, layout: ScanLayout): Embedded | null {
  if (!isValidEan13(code)) return null;
  const prefix = Number(code.slice(0, 2));
  if (prefix < layout.prefixFrom || prefix > layout.prefixTo) return null;
  const keyLen = 2 + layout.itemDigits;
  return { key: code.slice(0, keyLen), value: code.slice(keyLen, 12).replace(/^0+(?=\d)/, "") };
}

export interface ScanItem {
  id: string;
  barcode: string;
  unit: string;
  active: boolean;
}

export type ScanResult<I extends ScanItem> =
  | {
      type: "found";
      item: I /** Quantity carried by the code, when it has one. */;
      qty?: string /** Price in minor units carried by the code. */;
      priceMinor?: string;
    }
  | { type: "missing"; code: string /** What a new item should store as its barcode. */; barcode: string };

/** Resolves one scanned text: an exact barcode first, then an embedded weight/price code. */
export function resolveScan<I extends ScanItem>(raw: string, items: readonly I[], layout: ScanLayout): ScanResult<I> {
  const code = raw.trim();
  const active = items.filter((i) => i.active && i.barcode);
  const exact = active.find((i) => i.barcode === code);
  if (exact) return { type: "found", item: exact };
  const emb = parseEmbedded(code, layout);
  if (!emb) return { type: "missing", code, barcode: code };
  const item = active.find((i) => i.barcode === emb.key);
  if (!item) return { type: "missing", code, barcode: emb.key };
  if (layout.kind === "price") return { type: "found", item, priceMinor: emb.value };
  const qty = gramsToQty(emb.value, item.unit);
  return qty && qty !== "0" ? { type: "found", item, qty } : { type: "found", item };
}

/**
 * Tells a barcode reader typing into the page from a person: characters that arrive within `maxGapMs` of each other,
 * ended by Enter, with at least `minLen` of them.
 */
export class WedgeDetector {
  private buf = "";
  private last = 0;
  constructor(
    private readonly maxGapMs = 45,
    private readonly minLen = 4,
  ) {}
  /** Feeds one key press; returns the scanned text when Enter closes a burst. */
  push(key: string, at: number): string | null {
    if (key === "Enter") {
      const code = this.buf;
      this.buf = "";
      return code.length >= this.minLen ? code : null;
    }
    if (key.length !== 1) {
      this.buf = "";
      return null;
    }
    if (this.buf && at - this.last > this.maxGapMs) this.buf = "";
    this.buf += key;
    this.last = at;
    return null;
  }
  reset(): void {
    this.buf = "";
  }
}
