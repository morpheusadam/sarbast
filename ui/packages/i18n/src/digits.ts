import { useSyncExternalStore } from "react";
import type { Locale } from "./locale";

/** `native` = the locale's own digits (Persian for fa, Arabic-Indic for ckb). */
export type DigitSet = "native" | "latn";

const NATIVE_ZERO: Readonly<Record<Locale, number>> = {
  en: 0x30,
  fa: 0x06f0,
  ckb: 0x0660,
  ar: 0x0660,
  tr: 0x30,
  fr: 0x30,
};

/** Replace ASCII digits 0-9 in `text` with the digit set of `locale`. */
export function toDigits(text: string, locale: Locale, digits: DigitSet): string {
  if (digits === "latn" || locale === "en") return text;
  const zero = NATIVE_ZERO[locale];
  return text.replace(/[0-9]/g, (d) => String.fromCodePoint(zero + d.charCodeAt(0) - 0x30));
}

interface Separators {
  group: string;
  decimal: string;
}

/** The decimal mark a user of `locale` types. */
export function decimalMarkOf(locale: Locale): "." | "," {
  return locale === "tr" || locale === "fr" ? "," : ".";
}

function separators(locale: Locale, digits: DigitSet): Separators {
  // Turkish writes 1.250,50 whatever digit set is chosen.
  if (locale === "tr") return { group: ".", decimal: "," };
  // French writes 1 250,50 with a narrow no-break space.
  if (locale === "fr") return { group: " ", decimal: "," };
  if (locale !== "en" && digits === "native") return { group: "٬", decimal: "٫" };
  return { group: ",", decimal: "." };
}

/**
 * Format an integer or decimal string (IntStr / DecStr on the wire) without
 * going through floating point, so large money values stay exact.
 */
export function formatDecimalString(value: string, locale: Locale, digits: DigitSet): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return value;
  const [, sign = "", int = "0", frac] = m;
  const sep = separators(locale, digits);
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, sep.group);
  const body = frac ? `${grouped}${sep.decimal}${frac}` : grouped;
  // U+2212 minus keeps its shape in RTL text.
  return toDigits(`${sign ? "−" : ""}${body}`, locale, digits);
}

/** Minor-unit scale per currency; anything not listed has two decimals. */
const CURRENCY_SCALE: Readonly<Record<string, number>> = { IQD: 0, IRR: 0, IRT: 0 };

export function currencyScale(unit: string): number {
  return CURRENCY_SCALE[unit] ?? 2;
}

/** Turn an amount in minor units ("125050", USD) into its major-unit decimal string ("1250.50"). */
export function minorToDecimal(minor: string, unit: string): string {
  const m = /^(-?)(\d+)$/.exec(minor.trim());
  if (!m) return minor;
  const [, sign = "", digits = "0"] = m;
  const scale = currencyScale(unit);
  if (scale === 0) return `${sign}${digits}`;
  const padded = digits.padStart(scale + 1, "0");
  return `${sign}${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
}

const CALENDAR_LOCALE: Readonly<Record<Locale, string>> = {
  en: "en-GB",
  fa: "fa-IR-u-ca-persian",
  ckb: "ckb-IQ",
  ar: "ar-u-ca-gregory",
  tr: "tr-TR",
  fr: "fr-FR",
};

/** Format an ISO calendar date (YYYY-MM-DD); fa shows the Solar Hijri calendar. */
export type DateStyle = "long" | "month" | "day";

const DATE_STYLE: Record<DateStyle, Intl.DateTimeFormatOptions> = {
  long: { dateStyle: "long" },
  month: { month: "short", year: "numeric" },
  day: { month: "short", day: "numeric" },
};

export function formatIsoDate(
  iso: string,
  locale: Locale,
  digits: DigitSet,
  style: DateStyle = "long",
  calendar: CalendarSet = getCalendar(),
): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  const base = locale === "ckb" ? "en-GB" : CALENDAR_LOCALE[locale].replace(/-u-.*$/, "");
  const tag =
    calendar === "hijri"
      ? `${base}-u-ca-islamic-umalqura-nu-latn`
      : locale !== "fa"
        ? CALENDAR_LOCALE[locale]
        : calendar === "local"
          ? `${CALENDAR_LOCALE[locale]}-nu-latn`
          : "fa-IR-u-ca-gregory-nu-latn";
  const text = new Intl.DateTimeFormat(locale === "ckb" && calendar !== "hijri" ? "en-GB" : tag, {
    ...DATE_STYLE[style],
    timeZone: "UTC",
    ...(locale === "en" || locale === "ckb" || locale === "ar" ? { numberingSystem: "latn" } : {}),
  }).format(date);
  return toDigits(text, locale, digits);
}

/** `local` = the locale's own calendar (Solar Hijri for fa); `gregorian` forces Gregorian dates. */
export type CalendarSet = "local" | "gregorian" | "hijri";

const CALENDAR_KEY = "sarbast.calendar";

function readCalendar(): CalendarSet {
  try {
    const v = globalThis.localStorage?.getItem(CALENDAR_KEY);
    return v === "gregorian" || v === "hijri" ? v : "local";
  } catch {
    return "local";
  }
}

let currentCalendar: CalendarSet = readCalendar();

export function getCalendar(): CalendarSet {
  return currentCalendar;
}

export function setCalendar(next: CalendarSet): void {
  if (next === currentCalendar) return;
  currentCalendar = next;
  try {
    globalThis.localStorage?.setItem(CALENDAR_KEY, next);
  } catch {
    /* storage blocked: keep for this tab */
  }
  for (const fn of listeners) fn();
}

export function useCalendar(): CalendarSet {
  return useSyncExternalStore(subscribe, getCalendar, getCalendar);
}

const DIGITS_KEY = "sarbast.digits";

function readDigits(): DigitSet {
  try {
    return globalThis.localStorage?.getItem(DIGITS_KEY) === "latn" ? "latn" : "native";
  } catch {
    return "native";
  }
}

let currentDigits: DigitSet = readDigits();
const listeners = new Set<() => void>();

export function getDigitSet(): DigitSet {
  return currentDigits;
}

export function setDigitSet(next: DigitSet): void {
  if (next === currentDigits) return;
  currentDigits = next;
  try {
    globalThis.localStorage?.setItem(DIGITS_KEY, next);
  } catch {
    /* storage blocked: keep for this tab */
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useDigitSet(): DigitSet {
  return useSyncExternalStore(subscribe, getDigitSet, getDigitSet);
}

/** The company base currency code (set by the shell after sign-in); labels and amounts use it. */
let BASE_UNIT = "IQD";
export function baseUnit(): string {
  return BASE_UNIT;
}
export function setBaseUnit(code: string): void {
  BASE_UNIT = code;
}
