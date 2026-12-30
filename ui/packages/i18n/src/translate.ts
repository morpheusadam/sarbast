import type { MessageKey } from "./catalog";
import { useCalendar, useDigitSet } from "./digits";
import { formatDecimalString, formatIsoDate, minorToDecimal, toDigits } from "./digits";
import { resolveErrorKey, type ErrorShape } from "./error-key";
import type { Locale } from "./locale";
import { useLocale } from "./locale";
import { useSyncExternalStore } from "react";
import * as messages from "./paraglide/messages/_index.js";

export type MessageParams = Readonly<Record<string, string | number>>;
type MessageFn = (inputs: Record<string, string>, options: { locale: Locale }) => string;

const FSI = "⁨";
const PDI = "⁩";

/** Wrap an inserted value in a first-strong isolate so it cannot reorder the sentence (UXR-R12). */
export function isolate(value: string): string {
  return `${FSI}${value}${PDI}`;
}

const table = messages as unknown as Readonly<Record<string, MessageFn | undefined>>;

export function isMessageKey(key: string): key is MessageKey {
  return typeof table[key] === "function";
}

/**
 * Profile-scoped message overlay: while an edition profile is active it maps a message key to another
 * key (e.g. `core.contacts.title` -> `gold.tahesab.contacts.title`). A target that is not a real
 * message key is ignored, so a typo in a profile never shows a raw key.
 */
let overlay: Readonly<Record<string, string>> = {};
let overlayVersion = 0;
const overlayListeners = new Set<() => void>();

export function setMessageOverlay(map: Readonly<Record<string, string>> | null | undefined): void {
  overlay = map ?? {};
  overlayVersion += 1;
  for (const l of overlayListeners) l();
}

export function getMessageOverlay(): Readonly<Record<string, string>> {
  return overlay;
}

function subscribeOverlay(listener: () => void): () => void {
  overlayListeners.add(listener);
  return () => overlayListeners.delete(listener);
}

/** The key actually shown for `key` under the active overlay. */
export function overlayKey(key: MessageKey): MessageKey {
  const to = overlay[key];
  return to !== undefined && isMessageKey(to) ? to : key;
}

/**
 * Translate `key` for `locale`. Inserted values are isolated; numbers are shown
 * in the chosen digit set. An empty string in a not-yet-translated locale (ckb)
 * falls back to English.
 */
export function translate(
  key: MessageKey,
  locale: Locale,
  params: MessageParams = {},
  digits: "native" | "latn" = "native",
): string {
  const shown = overlayKey(key);
  const fn = table[shown];
  if (!fn) return key;
  const inputs: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    const text = typeof value === "number" ? toDigits(String(value), locale, digits) : value;
    inputs[name] = isolate(text);
  }
  const text = fn(inputs, { locale });
  return text === "" && locale !== "en" ? fn(inputs, { locale: "en" }) : text;
}

function currencyName(unit: string, locale: Locale): string {
  const key = `kit.currency.${unit.toLowerCase()}`;
  return isMessageKey(key) ? translate(key, locale) : unit;
}

export type Translate = (key: MessageKey, params?: MessageParams) => string;

/** `overlay` is only passed: it makes the compiled hook answer a new function when the overlay changes. */
function bind(locale: Locale, digits: "native" | "latn", overlay: number): Translate {
  void overlay;
  return (key, params) => translate(key, locale, params, digits);
}

/** Translator bound to the live locale; components re-render on a language switch. */
export function useT(): Translate {
  const locale = useLocale();
  const digits = useDigitSet();
  // The profile overlay arrives after the first paint. The translator must be a new function then:
  // a compiled component keeps the texts it has for the same function.
  const version = useSyncExternalStore(subscribeOverlay, () => overlayVersion);
  return bind(locale, digits, version);
}

export interface Formatters {
  /** IntStr / DecStr / number, grouped, in the chosen digit set. */
  number: (value: string | number) => string;
  /** ISO date (YYYY-MM-DD) in the locale's calendar. */
  date: (iso: string) => string;
  /** Month and year of an ISO date, short (chart axes). */
  month: (iso: string) => string;
  /** Day and short month of an ISO date (chart axes, compact lists). */
  day: (iso: string) => string;
  /** Free text whose ASCII digits follow the chosen digit set. */
  digits: (text: string) => string;
  /** Money in minor units, number only (no currency name). */
  amount: (money: { unit: string; minor: string }) => string;
  /** Money in minor units with the translated currency name after it. */
  money: (money: { unit: string; minor: string }) => string;
  /** Translated currency name, e.g. "dinars". */
  currency: (unit: string) => string;
}

export function useFormat(): Formatters {
  const locale = useLocale();
  const set = useDigitSet();
  const cal = useCalendar();
  return {
    number: (value) => formatDecimalString(String(value), locale, set),
    date: (iso) => formatIsoDate(iso, locale, set, "long", cal),
    month: (iso) => formatIsoDate(iso, locale, set, "month", cal),
    day: (iso) => formatIsoDate(iso, locale, set, "day", cal),
    digits: (text) => toDigits(text, locale, set),
    amount: (m) => formatDecimalString(minorToDecimal(m.minor, m.unit), locale, set),
    money: (m) =>
      `${formatDecimalString(minorToDecimal(m.minor, m.unit), locale, set)} ${currencyName(m.unit, locale)}`,
    currency: (unit) => currencyName(unit, locale),
  };
}

/**
 * The ONE error-to-sentence mapping (FLOW-4.7): a thrown capability error (anything carrying an `envelope`)
 * resolves through `resolveErrorKey`; everything else falls back to the module's generic message.
 * `onKey` lets a module react to a resolved key (e.g. a beep) without its own copy of the mapping.
 */
export function useErrorTextFor(generic: MessageKey, onKey?: (key: MessageKey) => void): (error: unknown) => string {
  const t = useT();
  return (error) => {
    const envelope = (error as { envelope?: ErrorShape } | null)?.envelope;
    if (envelope) {
      const hit = resolveErrorKey(envelope, isMessageKey);
      if (hit) {
        onKey?.(hit.key);
        return t(hit.key, hit.params);
      }
    }
    return t(generic);
  };
}
