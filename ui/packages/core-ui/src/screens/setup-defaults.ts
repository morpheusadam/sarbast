import type { CountryProfile, DecStr, EditionProfileId } from "@sarbast/client-core";
import type { Locale } from "@sarbast/i18n";
import { PRESETS } from "./settings";

/** The country preset a first-run wizard starts from: the setup language decides, never a fixed country (D8). */
export function presetForLocale(locale: Locale): "krg" | "iran" {
  return locale === "ckb" || locale === "ar" ? "krg" : "iran";
}

export function profileForLocale(locale: Locale): CountryProfile {
  const preset = presetForLocale(locale);
  return { preset, ...PRESETS[preset] };
}

/** D8: VAT is off for the gold edition, whatever the country preset says. */
export function effectiveProfile(profile: CountryProfile, edition: EditionProfileId | string): CountryProfile {
  return edition === "gold" ? { ...profile, tax_rate_pct: "0" as DecStr } : profile;
}
