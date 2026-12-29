import type { Money } from "@sarbast/client-core";
import { currencyScale, isMessageKey, type Locale, type MessageKey } from "@sarbast/i18n";
import { numberToWords } from "@sotun/kit";

/** A total spelled out: the whole units in words, any cents as a fraction, then the currency. */
export function amountInWords(
  { unit, minor }: Money,
  locale: Locale,
  t: (key: MessageKey) => string,
  number: (value: string) => string,
): string {
  const lang = locale === "ckb" ? "ckb" : locale === "fa" ? "fa" : "en";
  const key = `core.cheque.print.currency_${unit.toLowerCase()}`;
  const currency = isMessageKey(key) ? t(key) : unit;
  const scale = 10n ** BigInt(currencyScale(unit));
  const value = BigInt(minor) < 0n ? -BigInt(minor) : BigInt(minor);
  const cents = value % scale;
  return [
    numberToWords(value / scale, lang),
    cents ? `${lang === "en" ? "and" : "و"} ${number(String(cents))}/${number(String(scale))}` : "",
    currency,
  ]
    .filter(Boolean)
    .join(" ");
}
