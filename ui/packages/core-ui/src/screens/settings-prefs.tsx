import { useT } from "@sarbast/i18n";
import type { ReactNode } from "react";
import {
  DEFAULT_TIERS,
  PARTY_SEARCH_PREF,
  PrefCheck,
  PrefChoice,
  PrefColor,
  PrefGroup,
  PrefNumber,
  PrefText,
  SCAN_PREF,
  SHEET_PREF,
  useSheetPrefs,
} from "@sarbast/ui-kit";
import { useShop, useExample } from "../shop";
import { Panel } from "../ui";
import { ExcelSyncStatus } from "./settings-excel";
import { VOICE_PREF } from "../voice/voice-entry";
import { VoiceModelRow } from "../voice/voice-model";

/** Every per-device preference name used by the «General preferences» section (Tahesab TSETTINGS). */
export const PREF = {
  warnDupInvoice: "warn.dupInvoice",
  confirmSave: "msg.confirmSave",
  savedNote: "msg.savedNote",
  autoPartyCode: "entry.autoPartyCode",
  partyImage: "entry.partyImage",
  firstChequeBack: "entry.firstChequeBack",
  afterPrintManager: "after.printManager",
  afterAutoPrint: "after.autoPrint",
  alertsOnStart: "alerts.onStart",
  birthdayDays: "alerts.birthdayDays",
  unpaidCheques: "alerts.unpaidCheques",
  alertDrafts: "alerts.drafts",
  noPrintOnCollect: "cheque.noPrintOnCollect",
  labelNoWindow: "labelPrint.noWindow",
  labelToPrinter: "labelPrint.toPrinter",
  docNoWindow: "docPrint.noWindow",
  docRateLine: "docPrint.rateLine",
  rateStaleDays: "fx.staleDays",
  rateDefaultMode: "fx.defaultMode",
  bgImage: "look.bgImage",
  bgColor: "look.bgColor",
  inputColor: "look.inputColor",
  inputFocusColor: "look.inputFocusColor",
  rowColor: "look.rowColor",
  kbdLang: "look.kbdLang",
  reportRange: "setup.reportRange",
  excelDecimal: "setup.excelDecimal",
  printLang: "setup.printLang",
  vatMethod: "setup.vatMethod",
  fullYear: "setup.fullYear",
  hideTransferNote: "setup.hideTransferNote",
  editCodes: "setup.editCodes",
  ownerName: "owner.name",
  ownerEmail: "owner.email",
  ownerTrade: "owner.trade",
  ownerMobile: "owner.mobile",
  ownerEconomicNo: "owner.economicNo",
  ownerBrand: "owner.brand",
  ownerAddress: "owner.address",
  ownerCity: "owner.city",
  ownerPhone: "owner.phone",
  ownerLogo: "owner.logo",
  coinInBalance: "setup.coinInBalance",
  costMethod: "setup.costMethod",
  metalPriceSource: "setup.metalPriceSource",
  negativeStock: "setup.negativeStock",
  dupCustomer: "setup.dupCustomer",
  baseGold: "setup.baseGold",
  basePlatinum: "setup.basePlatinum",
  baseSilver: "setup.baseSilver",
  weightDigits: "setup.weightDigits",
} as const;

/** The check-box groups, listed once so a test can verify every key has a caption. */
export const PREF_LABEL_KEYS = [
  "core.prefs.warn.dup_invoice",
  "core.prefs.msg.confirm_save",
  "core.prefs.msg.saved_note",
  "core.prefs.entry.auto_party_code",
  "core.prefs.entry.party_image",
  "core.prefs.entry.first_cheque_back",
  "core.prefs.party_search.small_max",
  "core.prefs.party_search.mid_max",
  "core.prefs.party_search.min_small",
  "core.prefs.party_search.min_mid",
  "core.prefs.party_search.min_large",
  "core.prefs.sheet.enabled",
  "core.prefs.sheet.zeros",
  "core.prefs.sheet.formula",
  "core.prefs.sheet.enter",
  "core.prefs.sheet.fill_down",
  "core.prefs.sheet.today",
  "core.prefs.after.print_manager",
  "core.prefs.after.auto_print",
  "core.prefs.alerts.on_start",
  "core.prefs.alerts.birthday_days",
  "core.prefs.alerts.unpaid_cheques",
  "core.prefs.alerts.drafts",
  "core.prefs.cheque.no_print_on_collect",
  "core.prefs.label_print.no_window",
  "core.prefs.label_print.to_printer",
  "core.prefs.doc_print.no_window",
  "core.prefs.setup.full_year",
  "core.prefs.setup.hide_transfer_note",
  "core.prefs.setup.edit_codes",
  "core.scan.pref.scale_on",
  "core.scan.pref.adapter",
  "core.scan.pref.fake_grams",
  "core.scan.pref.fake_unsteady",
  "core.scan.pref.prefix_from",
  "core.scan.pref.prefix_to",
  "core.scan.pref.item_digits",
  "core.scan.pref.kind",
] as const;

/** "Spreadsheet-style input": one switch (default off); the single options sit behind a fold so the page stays calm. */
function SheetInputGroup() {
  const t = useT();
  const sheet = useSheetPrefs();
  return (
    <PrefGroup title={t("core.prefs.sheet.title")} hint={t("core.prefs.sheet.hint")}>
      <PrefCheck
        name={SHEET_PREF.enabled}
        fallback
        label={t("core.prefs.sheet.enabled")}
        hint={t("core.prefs.sheet.enabled_hint")}
      />
      {sheet.on ? (
        <details className="rounded-md border px-2 py-1" data-testid="sheet-more">
          <summary className="cursor-pointer text-small">{t("core.prefs.sheet.more")}</summary>
          <div className="mt-2 flex flex-col gap-2">
            <PrefCheck
              name={SHEET_PREF.zeros}
              label={t("core.prefs.sheet.zeros")}
              hint={t("core.prefs.sheet.zeros_hint")}
              fallback
            />
            <PrefCheck
              name={SHEET_PREF.formula}
              label={t("core.prefs.sheet.formula")}
              hint={t("core.prefs.sheet.formula_hint")}
              fallback
            />
            <PrefChoice
              name={SHEET_PREF.enter}
              label={t("core.prefs.sheet.enter")}
              hint={t("core.prefs.sheet.enter_hint")}
              options={[
                { value: "right", label: t("core.prefs.sheet.enter_right") },
                { value: "down", label: t("core.prefs.sheet.enter_down") },
              ]}
              fallback="right"
            />
            <PrefCheck
              name={SHEET_PREF.fillDown}
              label={t("core.prefs.sheet.fill_down")}
              hint={t("core.prefs.sheet.fill_down_hint")}
              fallback
            />
            <PrefCheck
              name={SHEET_PREF.today}
              label={t("core.prefs.sheet.today")}
              hint={t("core.prefs.sheet.today_hint")}
              fallback
            />
          </div>
        </details>
      ) : null}
    </PrefGroup>
  );
}

type PrefSectionId =
  | "preferences"
  | "setupprefs"
  | "alertprefs"
  | "printprefs"
  | "lookprefs"
  | "inputprefs"
  | "sheetprefs"
  | "scanprefs"
  | "ownerprefs";

/** One settings section: a titled panel with the per-device note and a two-column grid of pref groups. */
function PrefPanel({ id, title, children }: { id: PrefSectionId; title?: string; children: ReactNode }) {
  const t = useT();
  return (
    <Panel title={title ?? t(`core.settings.section.${id}`)}>
      <p className="text-caption text-muted-foreground">{t("core.prefs.device_hint")}</p>
      <div className="grid gap-3 lg:grid-cols-2">{children}</div>
    </Panel>
  );
}

/** Sales and document: warnings, messages and data-entry habits (8 controls). */
export function PreferencesSection() {
  const t = useT();
  return (
    <PrefPanel id="preferences">
      <PrefGroup title={t("core.prefs.warn.title")}>
        <PrefCheck name={PREF.warnDupInvoice} label={t("core.prefs.warn.dup_invoice")} fallback />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.msg.title")}>
        <PrefCheck name={PREF.confirmSave} label={t("core.prefs.msg.confirm_save")} />
        <PrefCheck name={PREF.savedNote} label={t("core.prefs.msg.saved_note")} fallback />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.entry.title")}>
        <PrefCheck name={PREF.autoPartyCode} label={t("core.prefs.entry.auto_party_code")} fallback />
        <PrefCheck name={PREF.partyImage} label={t("core.prefs.entry.party_image")} />
        <PrefNumber
          name={PREF.firstChequeBack}
          label={t("core.prefs.entry.first_cheque_back")}
          min={0}
          max={999999}
          fallback={1}
        />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.setup.title_party")}>
        <PrefChoice
          name={PREF.dupCustomer}
          label={t("core.prefs.setup.dup_customer")}
          fallback="error"
          options={[
            { value: "error", label: t("core.prefs.setup.dup_error") },
            { value: "allow", label: t("core.prefs.setup.dup_allow") },
          ]}
        />
        <PrefCheck name={PREF.editCodes} label={t("core.prefs.setup.edit_codes")} />
      </PrefGroup>
    </PrefPanel>
  );
}

/** Sales and document: reports, VAT, weights, base fineness and costing (8 controls). */
export function SetupPrefsSection() {
  const t = useT();
  const shop = useShop();
  return (
    <PrefPanel id="setupprefs" title={shop ? t("core.shop.setup_section") : undefined}>
      <PrefGroup title={t("core.prefs.setup.title")}>
        <PrefChoice
          name={PREF.reportRange}
          label={t("core.prefs.setup.report_range")}
          fallback="month"
          options={[
            { value: "month", label: t("core.prefs.setup.range_month") },
            { value: "year", label: t("core.prefs.setup.range_year") },
            { value: "all", label: t("core.prefs.setup.range_all") },
          ]}
        />
        {/* a shop has the real tax setting under "sales" instead */}
        {shop ? null : (
          <PrefChoice
            name={PREF.vatMethod}
            label={t("core.prefs.setup.vat_method")}
            fallback="line"
            options={[
              { value: "line", label: t("core.prefs.setup.vat_line") },
              { value: "total", label: t("core.prefs.setup.vat_total") },
            ]}
          />
        )}
        {shop ? null : (
          <>
            <PrefNumber
              name={PREF.weightDigits}
              label={t("core.prefs.setup.weight_digits")}
              min={0}
              max={4}
              fallback={3}
            />
            <PrefNumber
              name={PREF.baseGold}
              label={t("core.prefs.setup.base_gold")}
              min={1}
              max={1000}
              fallback={750}
            />
            <PrefNumber
              name={PREF.basePlatinum}
              label={t("core.prefs.setup.base_platinum")}
              min={1}
              max={1000}
              fallback={800}
            />
            <PrefNumber
              name={PREF.baseSilver}
              label={t("core.prefs.setup.base_silver")}
              min={1}
              max={1000}
              fallback={925}
            />
            <PrefChoice
              name={PREF.coinInBalance}
              label={t("core.prefs.setup.coin_in_balance")}
              fallback="count_value"
              options={[
                { value: "count_value", label: t("core.prefs.setup.coin_count_value") },
                { value: "weight", label: t("core.prefs.setup.coin_weight") },
              ]}
            />
            <PrefChoice
              name={PREF.costMethod}
              label={t("core.prefs.setup.cost_method")}
              fallback="making_avg"
              options={[
                { value: "making_avg", label: t("core.prefs.setup.cost_making_avg") },
                { value: "buy_avg", label: t("core.prefs.setup.cost_buy_avg") },
              ]}
            />
          </>
        )}
      </PrefGroup>
    </PrefPanel>
  );
}

/** Sales and document: start-up alerts and the metal price source (7 controls). */
export function AlertPrefsSection() {
  const t = useT();
  const shop = useShop();
  return (
    <PrefPanel id="alertprefs">
      <PrefGroup title={t("core.prefs.alerts.title")}>
        <PrefCheck name={PREF.alertsOnStart} label={t("core.prefs.alerts.on_start")} fallback />
        <PrefNumber
          name={PREF.birthdayDays}
          label={t("core.prefs.alerts.birthday_days")}
          min={0}
          max={60}
          fallback={3}
        />
        <PrefCheck name={PREF.unpaidCheques} label={t("core.prefs.alerts.unpaid_cheques")} fallback />
        <PrefCheck name={PREF.alertDrafts} label={t("core.prefs.alerts.drafts")} fallback />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.setup.title_reports")}>
        {shop ? null : (
          <PrefChoice
            name={PREF.metalPriceSource}
            label={t("core.prefs.setup.metal_price")}
            fallback="online"
            options={[
              { value: "online", label: t("core.prefs.setup.price_online") },
              { value: "manual", label: t("core.prefs.setup.price_manual") },
            ]}
          />
        )}
        <PrefCheck name={PREF.fullYear} label={t("core.prefs.setup.full_year")} fallback />
        <PrefCheck name={PREF.hideTransferNote} label={t("core.prefs.setup.hide_transfer_note")} />
      </PrefGroup>
    </PrefPanel>
  );
}

/** Print: what happens after saving, cheque, label and document printing, and the print language (7 controls). */
export function PrintPrefsSection() {
  const t = useT();
  return (
    <PrefPanel id="printprefs">
      <PrefGroup title={t("core.prefs.after.title")}>
        <PrefCheck name={PREF.afterPrintManager} label={t("core.prefs.after.print_manager")} />
        <PrefCheck name={PREF.afterAutoPrint} label={t("core.prefs.after.auto_print")} />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.cheque.title")}>
        <PrefCheck name={PREF.noPrintOnCollect} label={t("core.prefs.cheque.no_print_on_collect")} />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.label_print.title")}>
        <PrefCheck name={PREF.labelNoWindow} label={t("core.prefs.label_print.no_window")} />
        <PrefCheck name={PREF.labelToPrinter} label={t("core.prefs.label_print.to_printer")} />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.doc_print.title")}>
        <PrefCheck name={PREF.docNoWindow} label={t("core.prefs.doc_print.no_window")} />
        <PrefCheck name={PREF.docRateLine} label={t("core.prefs.doc_print.rate_line")} fallback />
        <PrefChoice
          name={PREF.printLang}
          label={t("core.prefs.setup.print_lang")}
          fallback="app"
          options={[
            { value: "app", label: t("core.prefs.setup.print_lang_app") },
            { value: "fa", label: t("shell.lang.fa") },
            { value: "en", label: t("shell.lang.en") },
            { value: "ckb", label: t("shell.lang.ckb") },
          ]}
        />
      </PrefGroup>
    </PrefPanel>
  );
}

/** App and look: background, colours and keyboard language (6 controls). */
export function LookPrefsSection() {
  const t = useT();
  return (
    <PrefPanel id="lookprefs">
      <PrefGroup title={t("core.prefs.look.title")}>
        <PrefText name={PREF.bgImage} label={t("core.prefs.look.bg_image")} dir="ltr" />
        <PrefColor name={PREF.bgColor} label={t("core.prefs.look.bg_color")} fallback="#ffffff" />
        <PrefColor name={PREF.inputColor} label={t("core.prefs.look.input_color")} fallback="#ffffff" />
        <PrefColor name={PREF.inputFocusColor} label={t("core.prefs.look.input_focus_color")} fallback="#fff7d6" />
        <PrefColor name={PREF.rowColor} label={t("core.prefs.look.row_color")} fallback="#dbeafe" />
        <PrefChoice
          name={PREF.kbdLang}
          label={t("core.prefs.look.kbd_lang")}
          fallback="auto"
          options={[
            { value: "auto", label: t("core.prefs.look.kbd_auto") },
            { value: "fa", label: t("shell.lang.fa") },
            { value: "en", label: t("shell.lang.en") },
            { value: "ckb", label: t("shell.lang.ckb") },
          ]}
        />
      </PrefGroup>
    </PrefPanel>
  );
}

/** Advanced: Excel import separator and the party search thresholds (6 controls). */
export function InputPrefsSection() {
  const t = useT();
  return (
    <PrefPanel id="inputprefs">
      <ExcelSyncStatus />
      <PrefGroup title={t("core.prefs.setup.title_excel")}>
        <PrefChoice
          name={PREF.excelDecimal}
          label={t("core.prefs.setup.excel_decimal")}
          fallback="."
          options={[
            { value: ".", label: t("core.prefs.setup.sep_dot") },
            { value: ",", label: t("core.prefs.setup.sep_comma") },
            { value: "/", label: t("core.prefs.setup.sep_slash") },
          ]}
        />
      </PrefGroup>
      <PrefGroup title={t("core.prefs.party_search.title")}>
        <PrefNumber
          name={PARTY_SEARCH_PREF.smallMax}
          label={t("core.prefs.party_search.small_max")}
          min={1}
          max={100000}
          fallback={DEFAULT_TIERS.smallMax}
        />
        <PrefNumber
          name={PARTY_SEARCH_PREF.midMax}
          label={t("core.prefs.party_search.mid_max")}
          min={1}
          max={1000000}
          fallback={DEFAULT_TIERS.midMax}
        />
        <PrefNumber
          name={PARTY_SEARCH_PREF.small}
          label={t("core.prefs.party_search.min_small")}
          min={0}
          max={10}
          fallback={DEFAULT_TIERS.small}
        />
        <PrefNumber
          name={PARTY_SEARCH_PREF.mid}
          label={t("core.prefs.party_search.min_mid")}
          min={0}
          max={10}
          fallback={DEFAULT_TIERS.mid}
        />
        <PrefNumber
          name={PARTY_SEARCH_PREF.large}
          label={t("core.prefs.party_search.min_large")}
          min={0}
          max={10}
          fallback={DEFAULT_TIERS.large}
        />
      </PrefGroup>
    </PrefPanel>
  );
}

/** Advanced: spreadsheet-style input and voice entry (7 controls). */
export function SheetPrefsSection() {
  const t = useT();
  return (
    <PrefPanel id="sheetprefs">
      <SheetInputGroup />
      <PrefGroup title={t("core.prefs.voice.title")} hint={t("core.prefs.voice.hint")}>
        <PrefCheck name={VOICE_PREF} label={t("core.prefs.voice.enabled")} hint={t("core.prefs.voice.enabled_hint")} />
        <VoiceModelRow />
      </PrefGroup>
    </PrefPanel>
  );
}

/** Advanced: scale and barcode scanning (8 controls). */
export function ScanPrefsSection() {
  const t = useT();
  return (
    <PrefPanel id="scanprefs">
      <PrefGroup title={t("core.scan.pref.title")} hint={t("core.scan.pref.hint")}>
        <PrefCheck name={SCAN_PREF.scaleOn} label={t("core.scan.pref.scale_on")} />
        <PrefChoice
          name={SCAN_PREF.scaleAdapter}
          label={t("core.scan.pref.adapter")}
          fallback="fake"
          options={[
            { value: "fake", label: t("core.scan.pref.adapter_fake") },
            { value: "webserial", label: t("core.scan.pref.adapter_serial") },
          ]}
        />
        <PrefNumber
          name={SCAN_PREF.fakeGrams}
          label={t("core.scan.pref.fake_grams")}
          min={0}
          max={99999999}
          fallback={500}
        />
        <PrefNumber
          name={SCAN_PREF.fakeUnsteady}
          label={t("core.scan.pref.fake_unsteady")}
          min={0}
          max={20}
          fallback={0}
        />
        <PrefNumber
          name={SCAN_PREF.prefixFrom}
          label={t("core.scan.pref.prefix_from")}
          min={10}
          max={99}
          fallback={20}
        />
        <PrefNumber name={SCAN_PREF.prefixTo} label={t("core.scan.pref.prefix_to")} min={10} max={99} fallback={29} />
        <PrefNumber name={SCAN_PREF.itemDigits} label={t("core.scan.pref.item_digits")} min={3} max={7} fallback={5} />
        <PrefChoice
          name={SCAN_PREF.valueKind}
          label={t("core.scan.pref.kind")}
          fallback="weight"
          options={[
            { value: "weight", label: t("core.scan.pref.kind_weight") },
            { value: "price", label: t("core.scan.pref.kind_price") },
          ]}
        />
      </PrefGroup>
    </PrefPanel>
  );
}

/** Company and business: owner details printed on documents. Address, city and phone live on the company record. */
export function OwnerPrefsSection() {
  const example = useExample();
  const t = useT();
  return (
    <PrefPanel id="ownerprefs">
      <PrefGroup title={t("core.prefs.owner.title")} hint={t("core.prefs.owner.hint")}>
        <PrefText name={PREF.ownerName} label={t("core.prefs.owner.name")} example={t("core.example.person")} />
        <PrefText
          name={PREF.ownerEmail}
          label={t("core.prefs.owner.email")}
          dir="ltr"
          example={t("core.example.email")}
        />
        <PrefText name={PREF.ownerTrade} label={t("core.prefs.owner.trade")} example={example("trade")} />
        <PrefText
          name={PREF.ownerMobile}
          label={t("core.prefs.owner.mobile")}
          dir="ltr"
          example={t("core.example.phone")}
        />
        <PrefText
          name={PREF.ownerEconomicNo}
          label={t("core.prefs.owner.economic_no")}
          dir="ltr"
          example={t("core.example.economic_no")}
        />
        <PrefText name={PREF.ownerBrand} label={t("core.prefs.owner.brand")} example={example("brand")} />
        <PrefText name={PREF.ownerLogo} label={t("core.prefs.owner.logo")} dir="ltr" example={t("core.example.logo")} />
      </PrefGroup>
    </PrefPanel>
  );
}
