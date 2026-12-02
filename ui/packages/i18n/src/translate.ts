import type { MessageKey } from "./catalog";
import { useDigitSet } from "./digits";
import { formatDecimalString, formatIsoDate, toDigits } from "./digits";
import type { Locale } from "./locale";
import { useLocale } from "./locale";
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
  const fn = table[key];
  if (!fn) return key;
  const inputs: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    const text = typeof value === "number" ? toDigits(String(value), locale, digits) : value;
    inputs[name] = isolate(text);
  }
  const text = fn(inputs, { locale });
  return text === "" && locale !== "en" ? fn(inputs, { locale: "en" }) : text;
}

export type Translate = (key: MessageKey, params?: MessageParams) => string;

/** Translator bound to the live locale; components re-render on a language switch. */
export function useT(): Translate {
  const locale = useLocale();
  const digits = useDigitSet();
  return (key, params) => translate(key, locale, params, digits);
}

export interface Formatters {
  /** IntStr / DecStr / number, grouped, in the chosen digit set. */
  number: (value: string | number) => string;
  /** ISO date (YYYY-MM-DD) in the locale's calendar. */
  date: (iso: string) => string;
  /** Free text whose ASCII digits follow the chosen digit set. */
  digits: (text: string) => string;
}

export function useFormat(): Formatters {
  const locale = useLocale();
  const set = useDigitSet();
  return {
    number: (value) => formatDecimalString(String(value), locale, set),
    date: (iso) => formatIsoDate(iso, locale, set),
    digits: (text) => toDigits(text, locale, set),
  };
}
