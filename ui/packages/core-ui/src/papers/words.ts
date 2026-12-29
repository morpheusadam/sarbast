import type { Money } from "@sarbast/client-core";
import { currencyScale, type Locale } from "@sarbast/i18n";
import { numberToWords } from "@sotun/kit";

/**
 * A total spelled out: the whole units in words, any cents as a fraction, then the currency.
 * `null` for a language numbers cannot be spelled in.
 */
export function amountInWords(
  { unit, minor }: Money,
  locale: Locale,
  currency: string,
  number: (value: string) => string,
): string | null {
  if (locale !== "en" && locale !== "fa" && locale !== "ckb") return null;
  const lang = locale;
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
