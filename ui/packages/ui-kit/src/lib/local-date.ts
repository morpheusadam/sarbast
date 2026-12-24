/**
 * Business-date helpers. A document date is the calendar day on the wall clock of the person
 * entering it, never the UTC day: between 00:00 and 03:30 in Tehran the UTC day is still
 * "yesterday". Never derive a date with `toISOString().slice(0, 10)` (lint-banned, FAM-8).
 */

const two = (n: number): string => String(n).padStart(2, "0");

/** The local calendar day of `d` (default: now) as YYYY-MM-DD. */
export function toLocalIsoDate(d: Date = new Date()): string {
  return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Today's local calendar day as YYYY-MM-DD. */
export function localToday(): string {
  return toLocalIsoDate(new Date());
}

/** The local calendar day of an epoch-millisecond timestamp. */
export function localDayOf(ms: number): string {
  return toLocalIsoDate(new Date(ms));
}

/** Adds whole days to a YYYY-MM-DD date (pure calendar math, no time zone involved). A bad input counts from today. */
export function addDaysIso(iso: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) ?? /^(\d{4})-(\d{2})-(\d{2})$/.exec(localToday());
  const d = new Date(Date.UTC(Number(m?.[1]), Number(m?.[2]) - 1, Number(m?.[3])));
  d.setUTCDate(d.getUTCDate() + days);
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
}
