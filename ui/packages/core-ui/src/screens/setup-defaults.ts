import type { CountryProfile, DecStr, EditionProfileId, IntStr, SystemNameKey } from "@sarbast/client-core";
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

/**
 * D8: VAT is off for the gold edition, whatever the country preset says. A Sales & Inventory shop
 * starts without it too (the shelf price is what is paid) and counts in Toman in Iran.
 */
export function effectiveProfile(profile: CountryProfile, edition: EditionProfileId | string): CountryProfile {
  if (edition !== "gold" && edition !== "inventory") return profile;
  const untaxed = { ...profile, tax_rate_pct: "0" as DecStr };
  // shops in Iran count in Toman; the preset's rial rounding is ten times that
  if (edition === "inventory" && profile.currency === "IRR")
    return { ...untaxed, currency: "IRT", rounding_minor: (BigInt(profile.rounding_minor) / 10n).toString() as IntStr };
  return untaxed;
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

/** The core control accounts, named in the setup language like the gold ones. */
const CORE_NAME_KEYS = [
  "cash",
  "bank",
  "ar",
  "ap",
  "sales",
  "sales_returns",
  "purchases",
  "cogs",
  "inventory",
  "tax_payable",
  "tax_receivable",
  "rounding",
  "retained_earnings",
  "opening_balance",
  "stock_adjustment",
  "cash_over_short",
  "walk_in_customer",
] as const satisfies readonly SystemNameKey[];

export function coreSystemNames(t: Translate): Partial<Record<SystemNameKey, string>> {
  const out: Partial<Record<SystemNameKey, string>> = {};
  for (const k of CORE_NAME_KEYS) out[k] = t(`core.setup.sys.${k}` as MessageKey);
  return out;
}

/** The gold app's ledger accounts named in the setup language, so no English name reaches the books. */
export function goldSystemNames(t: Translate): Partial<Record<SystemNameKey, string>> {
  const out: Partial<Record<SystemNameKey, string>> = {};
  for (const k of GOLD_NAME_KEYS) out[k] = t(`core.setup.sys.${k}` as MessageKey);
  return out;
}
