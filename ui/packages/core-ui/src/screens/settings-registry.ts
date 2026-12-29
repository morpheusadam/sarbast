import { PARTY_SEARCH_PREF, SCAN_PREF, SHEET_PREF, EXAMPLE_HINTS_PREF } from "@sarbast/ui-kit";
import { LIVE_RATES_PREF } from "../home/live-rates";
import { VOICE_PREF } from "../voice/voice-entry";
import { PREF } from "./settings-prefs";

/**
 * Settings information architecture (settings-ia.md): six groups plus a collapsed Advanced group.
 * Pure data, so the search and the tests read the same table the screen renders.
 */
export type GroupId = "company" | "rates" | "sales" | "print" | "access" | "app" | "advanced";

export const SETTINGS_GROUPS: readonly { id: GroupId; sections: readonly string[] }[] = [
  { id: "company", sections: ["company", "ownerprefs", "numbering", "lists", "companies"] },
  { id: "rates", sections: ["country", "rates", "market"] },
  { id: "sales", sections: ["preferences", "setupprefs", "alertprefs", "sms"] },
  { id: "print", sections: ["print", "printprefs"] },
  { id: "access", sections: ["users", "account", "devices"] },
  { id: "app", sections: ["appearance", "lookprefs"] },
  { id: "advanced", sections: ["inputprefs", "sheetprefs", "scanprefs", "backup", "attachments", "modules", "ai"] },
];

/** Sections that show the essentials shortcut list; it has no controls of its own. */
export const ESSENTIALS_SECTION = "essentials";

/** The group a section belongs to; unknown ids (module pages) fall back to the first group. */
export function groupOf(section: string): GroupId {
  return SETTINGS_GROUPS.find((g) => g.sections.includes(section))?.id ?? "company";
}

export const MAX_CONTROLS_PER_SECTION = 8;

/** One searchable control: its stored key (also the `data-pref` anchor), the section that shows it and its label. */
export interface RegistryRow {
  section: string;
  labelKey: string;
  /** Kept for the stored value but no longer shown (a duplicate of another control). */
  hidden?: boolean;
}

/** Every stored preference key in core (Tahesab TSETTINGS plus the R1 and R4 prefs). Module prefs register through their settings page. */
type CorePrefName =
  | (typeof PREF)[keyof typeof PREF]
  | (typeof SHEET_PREF)[keyof typeof SHEET_PREF]
  | (typeof PARTY_SEARCH_PREF)[keyof typeof PARTY_SEARCH_PREF]
  | (typeof SCAN_PREF)[keyof typeof SCAN_PREF]
  | typeof VOICE_PREF
  | typeof EXAMPLE_HINTS_PREF
  | typeof LIVE_RATES_PREF;

const row = (section: string, labelKey: string, hidden?: boolean): RegistryRow =>
  hidden ? { section, labelKey, hidden } : { section, labelKey };

/** A new pref key without a row here fails type checking; settings-registry.test.ts also checks it at run time. */
export const PREF_REGISTRY: Record<CorePrefName, RegistryRow> = {
  [PREF.warnDupInvoice]: row("preferences", "core.prefs.warn.dup_invoice"),
  [PREF.confirmSave]: row("preferences", "core.prefs.msg.confirm_save"),
  [PREF.savedNote]: row("preferences", "core.prefs.msg.saved_note"),
  [PREF.autoPartyCode]: row("preferences", "core.prefs.entry.auto_party_code"),
  [PREF.partyImage]: row("preferences", "core.prefs.entry.party_image"),
  [PREF.firstChequeBack]: row("preferences", "core.prefs.entry.first_cheque_back"),
  [PREF.dupCustomer]: row("preferences", "core.prefs.setup.dup_customer"),
  [PREF.editCodes]: row("preferences", "core.prefs.setup.edit_codes"),
  [PREF.reportRange]: row("setupprefs", "core.prefs.setup.report_range"),
  [PREF.rateStaleDays]: row("market", "core.prefs.setup.rate_stale_days"),
  [PREF.rateDefaultMode]: row("market", "core.prefs.setup.rate_default_mode"),
  [PREF.vatMethod]: row("setupprefs", "core.prefs.setup.vat_method"),
  [PREF.weightDigits]: row("setupprefs", "core.prefs.setup.weight_digits"),
  [PREF.baseGold]: row("setupprefs", "core.prefs.setup.base_gold"),
  [PREF.basePlatinum]: row("setupprefs", "core.prefs.setup.base_platinum"),
  [PREF.baseSilver]: row("setupprefs", "core.prefs.setup.base_silver"),
  [PREF.coinInBalance]: row("setupprefs", "core.prefs.setup.coin_in_balance"),
  [PREF.costMethod]: row("setupprefs", "core.prefs.setup.cost_method"),
  [PREF.alertsOnStart]: row("alertprefs", "core.prefs.alerts.on_start"),
  [PREF.birthdayDays]: row("alertprefs", "core.prefs.alerts.birthday_days"),
  [PREF.unpaidCheques]: row("alertprefs", "core.prefs.alerts.unpaid_cheques"),
  [PREF.alertDrafts]: row("alertprefs", "core.prefs.alerts.drafts"),
  [PREF.metalPriceSource]: row("alertprefs", "core.prefs.setup.metal_price"),
  [PREF.fullYear]: row("alertprefs", "core.prefs.setup.full_year"),
  [PREF.hideTransferNote]: row("alertprefs", "core.prefs.setup.hide_transfer_note"),
  [PREF.afterPrintManager]: row("printprefs", "core.prefs.after.print_manager"),
  [PREF.afterAutoPrint]: row("printprefs", "core.prefs.after.auto_print"),
  [PREF.noPrintOnCollect]: row("printprefs", "core.prefs.cheque.no_print_on_collect"),
  [PREF.labelNoWindow]: row("printprefs", "core.prefs.label_print.no_window"),
  [PREF.labelToPrinter]: row("printprefs", "core.prefs.label_print.to_printer"),
  [PREF.docNoWindow]: row("printprefs", "core.prefs.doc_print.no_window"),
  [PREF.docRateLine]: row("printprefs", "core.prefs.doc_print.rate_line"),
  [PREF.printLang]: row("printprefs", "core.prefs.setup.print_lang"),
  [PREF.bgImage]: row("lookprefs", "core.prefs.look.bg_image"),
  [PREF.bgColor]: row("lookprefs", "core.prefs.look.bg_color"),
  [PREF.inputColor]: row("lookprefs", "core.prefs.look.input_color"),
  [PREF.inputFocusColor]: row("lookprefs", "core.prefs.look.input_focus_color"),
  [PREF.rowColor]: row("lookprefs", "core.prefs.look.row_color"),
  [PREF.kbdLang]: row("lookprefs", "core.prefs.look.kbd_lang"),
  [PREF.ownerName]: row("ownerprefs", "core.prefs.owner.name"),
  [PREF.ownerEmail]: row("ownerprefs", "core.prefs.owner.email"),
  [PREF.ownerTrade]: row("ownerprefs", "core.prefs.owner.trade"),
  [PREF.ownerMobile]: row("ownerprefs", "core.prefs.owner.mobile"),
  [PREF.ownerEconomicNo]: row("ownerprefs", "core.prefs.owner.economic_no"),
  [PREF.ownerBrand]: row("ownerprefs", "core.prefs.owner.brand"),
  [PREF.ownerLogo]: row("ownerprefs", "core.prefs.owner.logo"),
  // Duplicates of the company contact details and of the company stock rule: key kept, control removed.
  [PREF.ownerAddress]: row("ownerprefs", "core.prefs.owner.address", true),
  [PREF.ownerCity]: row("ownerprefs", "core.prefs.owner.city", true),
  [PREF.ownerPhone]: row("ownerprefs", "core.prefs.owner.phone", true),
  [PREF.negativeStock]: row("company", "core.prefs.setup.negative_stock", true),
  [PREF.excelDecimal]: row("inputprefs", "core.prefs.setup.excel_decimal"),
  [PARTY_SEARCH_PREF.smallMax]: row("inputprefs", "core.prefs.party_search.small_max"),
  [PARTY_SEARCH_PREF.midMax]: row("inputprefs", "core.prefs.party_search.mid_max"),
  [PARTY_SEARCH_PREF.small]: row("inputprefs", "core.prefs.party_search.min_small"),
  [PARTY_SEARCH_PREF.mid]: row("inputprefs", "core.prefs.party_search.min_mid"),
  [PARTY_SEARCH_PREF.large]: row("inputprefs", "core.prefs.party_search.min_large"),
  [SHEET_PREF.enabled]: row("sheetprefs", "core.prefs.sheet.enabled"),
  [SHEET_PREF.zeros]: row("sheetprefs", "core.prefs.sheet.zeros"),
  [SHEET_PREF.formula]: row("sheetprefs", "core.prefs.sheet.formula"),
  [SHEET_PREF.enter]: row("sheetprefs", "core.prefs.sheet.enter"),
  [SHEET_PREF.fillDown]: row("sheetprefs", "core.prefs.sheet.fill_down"),
  [SHEET_PREF.today]: row("sheetprefs", "core.prefs.sheet.today"),
  [VOICE_PREF]: row("sheetprefs", "core.prefs.voice.enabled"),
  [SCAN_PREF.scaleOn]: row("scanprefs", "core.scan.pref.scale_on"),
  [SCAN_PREF.scaleAdapter]: row("scanprefs", "core.scan.pref.adapter"),
  [SCAN_PREF.fakeGrams]: row("scanprefs", "core.scan.pref.fake_grams"),
  [SCAN_PREF.fakeUnsteady]: row("scanprefs", "core.scan.pref.fake_unsteady"),
  [SCAN_PREF.prefixFrom]: row("scanprefs", "core.scan.pref.prefix_from"),
  [SCAN_PREF.prefixTo]: row("scanprefs", "core.scan.pref.prefix_to"),
  [SCAN_PREF.itemDigits]: row("scanprefs", "core.scan.pref.item_digits"),
  [SCAN_PREF.valueKind]: row("scanprefs", "core.scan.pref.kind"),
  [EXAMPLE_HINTS_PREF]: row("appearance", "core.settings.example_hints.label"),
  [LIVE_RATES_PREF]: row("market", "core.settings.live_rates.title"),
};

/** One searchable control from any source (core registry or a module settings page). */
export interface SearchRow {
  anchor: string;
  section: string;
  labelKey: string;
}

/**
 * What the shop edition neither shows nor finds, by stored key or label key: everything of the gold
 * trade, the live-price providers of the home page, and the tax method (a shop sets its tax under "sales").
 */
export const SHOP_HIDDEN: ReadonlySet<string> = new Set([
  PREF.vatMethod,
  PREF.weightDigits,
  PREF.baseGold,
  PREF.basePlatinum,
  PREF.baseSilver,
  PREF.coinInBalance,
  PREF.costMethod,
  PREF.metalPriceSource,
  "core.settings.country.weight_unit",
  "core.settings.country.mithqal_grams",
  "core.settings.market.metals",
  "core.settings.market.fx",
  "core.settings.market.crypto",
  "core.settings.market.provider",
  "core.settings.market.key",
  "core.settings.market.refresh",
]);

/** The visible core rows, in registry order. */
export function coreSearchRows(shop = false): SearchRow[] {
  return Object.entries(PREF_REGISTRY).flatMap(([anchor, r]) =>
    r.hidden || (shop && SHOP_HIDDEN.has(anchor)) ? [] : [{ anchor, section: r.section, labelKey: r.labelKey }],
  );
}

/** Visible controls per section, for the "at most 8 per section" rule. */
export function controlCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of coreSearchRows()) counts[r.section] = (counts[r.section] ?? 0) + 1;
  return counts;
}

/** The essentials: each is a shortcut to the control that owns the value. */
export interface EssentialRow {
  id: string;
  labelKey: string;
  section: string;
  anchor?: string;
}

export const ESSENTIALS: readonly EssentialRow[] = [
  { id: "company_name", labelKey: "core.settings.company.name", section: "company" },
  { id: "currency", labelKey: "core.settings.country.currency", section: "country" },
  { id: "calendar", labelKey: "core.settings.country.calendar", section: "country" },
  { id: "tax_rate", labelKey: "core.settings.country.tax_rate", section: "country" },
  {
    id: "fiscal_year",
    labelKey: "core.settings.company.fiscal_year_start",
    section: "company",
    anchor: "company.fiscal_year_start",
  },
  { id: "working_date", labelKey: "shell.working_date.title", section: "company" },
  {
    id: "cash_box",
    labelKey: "core.settings.company.default_cash_box",
    section: "company",
    anchor: "company.default_cash_box",
  },
  {
    id: "doc_currency",
    labelKey: "core.settings.company.default_doc_currency",
    section: "company",
    anchor: "company.default_doc_currency",
  },
  { id: "karat", labelKey: "core.prefs.setup.base_gold", section: "setupprefs", anchor: PREF.baseGold },
  { id: "print_lang", labelKey: "core.prefs.setup.print_lang", section: "printprefs", anchor: PREF.printLang },
  { id: "hints", labelKey: "core.settings.example_hints.label", section: "appearance", anchor: EXAMPLE_HINTS_PREF },
  { id: "language", labelKey: "shell.prefs.language", section: "appearance" },
];
