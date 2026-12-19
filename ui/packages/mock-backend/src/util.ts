import { intStr, type IntStr, type IsoDate, isoDate, type Money } from "@sarbast/client-core";

/** Deterministic PRNG (mulberry32) so fixtures and screenshots are stable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(r: () => number, list: readonly T[]): T {
  const item = list[Math.floor(r() * list.length)];
  if (item === undefined) throw new Error("pick from empty list");
  return item;
}

export function between(r: () => number, min: number, max: number): number {
  return min + Math.floor(r() * (max - min + 1));
}

export function iso(d: Date): IsoDate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return isoDate(`${y}-${m}-${day}`);
}

export function addDays(d: Date, days: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + days);
  return out;
}

export function monthStart(d: Date, offset = 0): Date {
  return new Date(d.getFullYear(), d.getMonth() + offset, 1);
}

/** Money in IQD (no minor unit); `minor` may be a bigint, integer string or safe integer. */
export function iqd(minor: bigint | string | number): Money {
  return { unit: "IQD", minor: intStr(typeof minor === "number" ? String(Math.trunc(minor)) : minor) };
}

/** Money in USD cents. */
export function usd(minor: bigint | string | number): Money {
  return { unit: "USD", minor: intStr(typeof minor === "number" ? String(Math.trunc(minor)) : minor) };
}

export function big(m: Money | IntStr | string): bigint {
  return BigInt(typeof m === "string" ? m : m.minor);
}

export function round(value: bigint, step: bigint): bigint {
  return ((value + step / 2n) / step) * step;
}

export function stamp(d: Date, hour: number, minute: number): string {
  const out = new Date(d);
  out.setHours(hour, minute, 0, 0);
  return out.toISOString();
}

export function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}

/** Search fold, the same table as the server's `search::fold`: ي/ى to ی, ك to ک, Persian and Arabic digits to ASCII, marks, tatweel and ZWNJ dropped, lowercase, one space. */
export function foldName(text: string): string {
  let out = "";
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === "\u064a" || ch === "\u0649") out += "\u06cc";
    else if (ch === "\u0643") out += "\u06a9";
    else if (c >= 0x0660 && c <= 0x0669) out += String(c - 0x0660);
    else if (c >= 0x06f0 && c <= 0x06f9) out += String(c - 0x06f0);
    else if ((c >= 0x064b && c <= 0x065f) || c === 0x0670 || c === 0x0640 || c === 0x200c) continue;
    else out += ch.toLowerCase();
  }
  return out.replace(/\s+/g, " ").trim();
}
