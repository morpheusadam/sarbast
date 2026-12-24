import type { CountryProfile, DecStr, EditionProfileId, SystemNameKey } from "@sarbast/client-core";
import type { Locale, MessageKey, Translate } from "@sarbast/i18n";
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

const GOLD_NAME_KEYS = [
  "gold_profit",
  "gold_sales_discount",
  "gold_stock",
  "gold_party",
  "gold_cost_of_sales",
  "gold_opening",
  "gold_weight_diff",
  "gold_sales",
  "gold_wage",
  "gold_purchases",
  "gold_making_cost",
  "coin_stock",
  "coin_party",
  "stone_stock",
  "stone_cost",
  "plating_income",
  "plating_cost",
  "gold_workshop",
  "gold_workshop_loss",
  "gold_conversion",
  "coin_cost",
] as const satisfies readonly SystemNameKey[];

/** The gold app's ledger accounts named in the setup language, so no English name reaches the books. */
export function goldSystemNames(t: Translate): Partial<Record<SystemNameKey, string>> {
  const out: Partial<Record<SystemNameKey, string>> = {};
  for (const k of GOLD_NAME_KEYS) out[k] = t(`core.setup.sys.${k}` as MessageKey);
  return out;
}
