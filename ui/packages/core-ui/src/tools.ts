import { gregorianToJalali, jalaliMonthLength, jalaliToGregorian } from "@sarbast/ui-kit";

/** EAN-13 check digit for the first 12 digits (TP-111 barcode manager). */
export function ean13Check(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

/** Complete 12 or 13 digits into a valid EAN-13; null when the digits cannot make one. */
export function toEan13(digits: string): string | null {
  if (!/^\d{12,13}$/.test(digits)) return null;
  const first = digits.slice(0, 12);
  const full = first + ean13Check(first);
  return digits.length === 13 && digits !== full ? null : full;
}

export interface ParsedBarcode {
  value: string;
  kind: "ean13" | "ean8" | "numeric" | "text";
  valid: boolean;
}

/** Read a scanned code: what kind it is and whether its check digit holds. */
export function parseBarcode(raw: string): ParsedBarcode {
  const value = raw.trim();
  if (/^\d{13}$/.test(value)) return { value, kind: "ean13", valid: toEan13(value) === value };
  if (/^\d{8}$/.test(value)) {
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += Number(value[i]) * (i % 2 === 0 ? 3 : 1);
    return { value, kind: "ean8", valid: (10 - (sum % 10)) % 10 === Number(value[7]) };
  }
  if (/^\d+$/.test(value)) return { value, kind: "numeric", valid: true };
  return { value, kind: "text", valid: value.length > 0 };
}

/** Next code of a numbered series: prefix + zero-padded counter. */
export function seriesCode(prefix: string, next: number, digits: number): string {
  return prefix + String(next).padStart(digits, "0");
}

export interface CalendarCell {
  iso: string;
  jalali: { y: number; m: number; d: number };
  hijri: string;
  gregorianDay: number;
}

const HIJRI = (() => {
  try {
    return new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", {
      day: "numeric",
      month: "numeric",
      year: "numeric",
    });
  } catch {
    return null;
  }
})();

/** Hijri day/month/year of an ISO day as "d/m/y"; empty when the runtime has no Hijri calendar. */
export function hijriOf(iso: string): string {
  if (!HIJRI) return "";
  const parts = HIJRI.formatToParts(new Date(`${iso}T12:00:00Z`));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")}`;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isoOf(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** The days of one Jalali month with their Gregorian and Hijri dates, and the weekday of day 1 (0 = Saturday). */
export function jalaliMonthCells(y: number, m: number): { cells: CalendarCell[]; offset: number } {
  const len = jalaliMonthLength(y, m);
  const cells: CalendarCell[] = [];
  for (let d = 1; d <= len; d++) {
    const g = jalaliToGregorian(y, m, d);
    const iso = isoOf(g.y, g.m, g.d);
    cells.push({
      iso,
      jalali: { y, m, d },
      hijri: hijriOf(iso),
      gregorianDay: Number(iso.slice(8, 10)),
    });
  }
  const first = new Date(`${cells[0]?.iso}T12:00:00Z`).getUTCDay();
  return { cells, offset: (first + 1) % 7 };
}

/** Jalali year and month of an ISO day. */
export function jalaliMonthOf(iso: string): { y: number; m: number } {
  const j = gregorianToJalali(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10)));
  return { y: j.y, m: j.m };
}

export { isoOf };
