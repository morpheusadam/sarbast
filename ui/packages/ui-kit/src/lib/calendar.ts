/**
 * Solar Hijri (Jalali) <-> Gregorian conversion, plus parsing/formatting of the
 * dates a user types. The arithmetic is the well-known 33-year-cycle algorithm
 * (valid 1178-1633 AP); ISO `YYYY-MM-DD` stays the value contract everywhere.
 */
import { shortYear, wantsFullYear } from "./pref-effects";

export type DateCalendar = "jalali" | "gregorian";
export type DateDigits = "latn" | "persian" | "arabic";

const BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178,
];

const div = (a: number, b: number): number => Math.trunc(a / b);
const mod = (a: number, b: number): number => a - Math.trunc(a / b) * b;

function jalCal(jy: number): { leap: number; gy: number; march: number } | null {
  const last = BREAKS.length - 1;
  if (jy < BREAKS[0]! || jy >= BREAKS[last]!) return null;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0]!;
  let jump = 0;
  for (let i = 1; i <= last; i += 1) {
    const jm = BREAKS[i]!;
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;
  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): { gy: number; gm: number; gd: number } {
  let j = 4 * jdn + 139361631;
  j += div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

export interface YMD {
  y: number;
  m: number;
  d: number;
}

export function isJalaliLeap(jy: number): boolean {
  const r = jalCal(jy);
  return r !== null && r.leap === 0;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeap(jy) ? 30 : 29;
}

export function gregorianToJalali(gy: number, gm: number, gd: number): YMD {
  const jdn = g2d(gy, gm, gd);
  let jy = d2g(jdn).gy - 621;
  const r = jalCal(jy);
  if (!r) return { y: jy, m: gm, d: gd };
  const jdn1f = g2d(r.gy, 3, r.march);
  let k = jdn - jdn1f;
  if (k >= 0) {
    if (k <= 185) return { y: jy, m: 1 + div(k, 31), d: mod(k, 31) + 1 };
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  return { y: jy, m: 7 + div(k, 30), d: mod(k, 30) + 1 };
}

export function jalaliToGregorian(jy: number, jm: number, jd: number): YMD {
  const r = jalCal(jy);
  if (!r) return { y: jy, m: jm, d: jd };
  const jdn = g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
  const g = d2g(jdn);
  return { y: g.gy, m: g.gm, d: g.gd };
}

const pad = (n: number, w: number): string => String(n).padStart(w, "0");

function validGregorian(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Digits of the three digit sets folded to ASCII. */
export function foldDigits(text: string): string {
  return text.replace(/[۰-۹٠-٩]/g, (c) => {
    const cp = c.codePointAt(0)!;
    return String(cp >= 0x06f0 ? cp - 0x06f0 : cp - 0x0660);
  });
}

function withDigits(text: string, digits: DateDigits): string {
  if (digits === "latn") return text;
  const zero = digits === "persian" ? 0x06f0 : 0x0660;
  return text.replace(/[0-9]/g, (c) => String.fromCodePoint(zero + c.charCodeAt(0) - 0x30));
}

/** ISO `YYYY-MM-DD` -> the text shown in the field (`1405/10/02` for Jalali). */
export function isoToDisplay(iso: string, calendar: DateCalendar, digits: DateDigits): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  if (calendar === "gregorian") return withDigits(`${m[1]}/${m[2]}/${m[3]}`, digits);
  const j = gregorianToJalali(Number(m[1]), Number(m[2]), Number(m[3]));
  const text = withDigits(`${pad(j.y, 4)}/${pad(j.m, 2)}/${pad(j.d, 2)}`, digits);
  return wantsFullYear() ? text : shortYear(text);
}

/**
 * What a user typed -> ISO, or null when it is not a real date.
 * Accepts Persian/Arabic/Latin digits and `/ - . space` separators; a
 * 2-digit Jalali year means 14xx. Gregorian input accepts `YYYY/M/D`.
 */
export function displayToIso(text: string, calendar: DateCalendar): string | null {
  const parts = foldDigits(text.trim())
    .split(/[\s/.\-٫،]+/)
    .filter(Boolean);
  if (parts.length !== 3 || !parts.every((p) => /^\d+$/.test(p))) return null;
  const [y0, m, d] = parts.map(Number) as [number, number, number];
  let y = y0;
  if (calendar === "jalali") {
    if (parts[0]!.length <= 2) y += 1400;
    if (m < 1 || m > 12 || d < 1 || d > jalaliMonthLength(y, m)) return null;
    if (y < 1178 || y > 1632) return null;
    const g = jalaliToGregorian(y, m, d);
    return `${pad(g.y, 4)}-${pad(g.m, 2)}-${pad(g.d, 2)}`;
  }
  if (parts[0]!.length <= 2) y += 2000;
  if (!validGregorian(y, m, d)) return null;
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}
