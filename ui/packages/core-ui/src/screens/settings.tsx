import { staffReach, staffRole } from "@sarbast/client-core";
import type {
  Company,
  ListItem,
  ListKind,
  CountryProfile,
  NumberingRule,
  PrintSettings,
  Settings,
  User,
} from "@sarbast/client-core";
import type { RestoreResult } from "@sarbast/client-core";
import { decStr, intStr, isDecimal } from "@sarbast/client-core";
import {
  type DigitSet,
  type Locale,
  isLocale,
  locales,
  setAppLocale,
  setDigitSet,
  useDigitSet,
  dirOf,
  useFormat,
  useLocale,
  useT,
} from "@sarbast/i18n";
import { type IconComponent, useModules } from "@sarbast/sdk";
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  isTypingTarget,
  Kbd,
  KEYS,
  EXAMPLE_HINTS_PREF,
  PrefCheck,
  matchesText,
  matchKey,
  NativeSelect,
  QueryState,
  StatusChip,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  useToast,
  useUiMode,
  useViewFocus,
  foldNumberText,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import {
  Building2,
  DatabaseBackup,
  Globe2,
  Hash,
  Coins,
  Star,
  FileSpreadsheet,
  ScanBarcode,
  UserRound,
  MessageSquare,
  ChevronDown,
  KeyRound,
  Laptop,
  ListTree,
  Monitor,
  Palette,
  Paperclip,
  Pencil,
  Printer,
  SlidersHorizontal,
  Puzzle,
  Sparkles,
  Smartphone,
  Trash2,
  TrendingUp,
  Users,
} from "lucide-react";
import { badEmail, badWebsite } from "../papers/checks";
import { ShopCompanyFields } from "../papers/company-fields";
import { PapersSection } from "../papers/settings";
import { ExcelExportPanel } from "./excel-export";
import { ExcelImportPanel } from "./excel-import";
import { AiSection } from "./settings-ai";
import { MarketSection } from "./settings-market";
import { SmsSection } from "./settings-sms";
import { useAskDelete } from "./ask-delete";
import { BackupExtras, BackupSafety } from "./backup-safety";
import { type ComponentType, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { clockDriftSeconds, useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useStamp } from "../lib";
import { resetHomeLayout } from "../home/layout";
import { liveRateFiatCodes, useLiveRates } from "../home/live-rates";
import { hashPrintLock } from "../print-lock";
import { getChequeAlertDays, setChequeAlertDays } from "./desk-parts";
import {
  AlertPrefsSection,
  InputPrefsSection,
  LookPrefsSection,
  OwnerPrefsSection,
  PreferencesSection,
  PrintPrefsSection,
  ScanPrefsSection,
  SetupPrefsSection,
  SheetPrefsSection,
} from "./settings-prefs";
import { EssentialsSection } from "./settings-essentials";
import { ESSENTIALS_SECTION, SETTINGS_GROUPS, coreSearchRows, SHOP_HIDDEN } from "./settings-registry";
import { CORE_SECTION_IDS, resolveSection } from "./settings-routes";
import { Panel, Screen, SelectField, TextField } from "../ui";
import { PAPERS } from "./print";
import { CompaniesSection } from "./companies";
import { ApiKeys } from "./api-keys";
import { ProfileSection } from "./profile-section";
import { ImportStaff } from "./import-staff";
import { RemoveStaff } from "./staff";
import { AccountSection, InviteUser, ResetPassword, TotpSection, UserAccess } from "./users";
import { PhonesPanel } from "./settings-phones";
import { type PickedBackup, RestoreDialog } from "./restore-dialog";
import { WallpaperPanel } from "./settings-wallpaper";
import { ZhmeryarImportCard } from "./zhmeryar-import";
import { useShop, useExample } from "../shop";
import { SalesSection } from "./settings-sales";
import { DocDescriptions } from "./settings-doc-descriptions";

type CoreSection =
  | "company"
  | "country"
  | "rates"
  | "market"
  | "numbering"
  | "print"
  | "users"
  | "account"
  | "devices"
  | "backup"
  | "attachments"
  | "companies"
  | "appearance"
  | "preferences"
  | "lists"
  | "modules"
  | "ai"
  | "essentials"
  | "setupprefs"
  | "alertprefs"
  | "printprefs"
  | "lookprefs"
  | "inputprefs"
  | "sheetprefs"
  | "scanprefs"
  | "ownerprefs"
  | "sms";

const CORE_SECTIONS: readonly { id: CoreSection; icon: IconComponent }[] = [
  { id: "company", icon: Building2 },
  { id: "country", icon: Globe2 },
  { id: "rates", icon: Coins },
  { id: "market", icon: TrendingUp },
  { id: "numbering", icon: Hash },
  { id: "print", icon: Printer },
  { id: "users", icon: Users },
  { id: "account", icon: KeyRound },
  { id: "devices", icon: Laptop },
  { id: "backup", icon: DatabaseBackup },
  { id: "attachments", icon: Paperclip },
  { id: "companies", icon: Building2 },
  { id: "appearance", icon: Palette },
  { id: "preferences", icon: SlidersHorizontal },
  { id: "lists", icon: ListTree },
  { id: "modules", icon: Puzzle },
  { id: "ai", icon: Sparkles },
  { id: "essentials", icon: Star },
  { id: "setupprefs", icon: SlidersHorizontal },
  { id: "alertprefs", icon: SlidersHorizontal },
  { id: "printprefs", icon: Printer },
  { id: "lookprefs", icon: Palette },
  { id: "inputprefs", icon: FileSpreadsheet },
  { id: "sheetprefs", icon: FileSpreadsheet },
  { id: "scanprefs", icon: ScanBarcode },
  { id: "ownerprefs", icon: UserRound },
  { id: "sms", icon: MessageSquare },
];

/** Labels inside each section, so the search box finds a setting and not only a section. */
export const SEARCH_KEYS: Record<CoreSection, readonly string[]> = {
  sms: ["core.sms.panel.title", "core.sms.panel.key", "core.sms.auto.title"],
  company: [
    "core.settings.company.name",
    "core.settings.company.legal_name",
    "core.contact.tax_id",
    "core.contact.phone",
    "core.contact.city",
    "core.contact.address",
    "core.settings.company.seller_required",
    "core.settings.company.approval_required",
    "core.settings.company.allow_negative_stock",
  ],
  country: [
    "core.settings.country.preset",
    "core.settings.country.currency",
    "core.settings.country.second_currency",
    "core.settings.country.calendar",
    "core.settings.country.weight_unit",
    "core.settings.country.mithqal_grams",
    "core.settings.country.rounding",
    "core.settings.country.tax_rate",
  ],
  rates: ["core.settings.rates.code", "core.settings.rates.rate", "core.settings.rates.add"],
  market: [
    "core.settings.market.metals",
    "core.settings.market.fx",
    "core.settings.market.crypto",
    "core.settings.market.provider",
    "core.settings.market.key",
    "core.settings.market.refresh",
  ],
  numbering: ["core.settings.numbering.prefix", "core.settings.numbering.next", "core.settings.numbering.padding"],
  print: [
    "core.print.paper",
    "core.print.copies",
    "core.settings.print.auto_print",
    "core.settings.print.header_note",
    "core.settings.print.footer_note",
    "core.settings.print.show_signatures",
  ],
  account: ["core.settings.account.title"],
  users: ["core.settings.users.username", "core.settings.users.role", "core.settings.users.roles"],
  devices: ["core.settings.devices.type", "core.settings.devices.last_seen"],
  backup: ["core.settings.backup.now", "core.settings.backup.auto", "core.settings.backup.keep_count"],
  attachments: ["core.settings.attachments.max_mb", "core.settings.attachments.max_files"],
  companies: ["core.settings.companies.title", "core.settings.companies.new"],
  appearance: ["shell.prefs.language", "shell.prefs.digits", "core.settings.alerts.cheque_days"],
  essentials: [],
  preferences: [],
  setupprefs: [],
  alertprefs: [],
  printprefs: [],
  lookprefs: [],
  inputprefs: [],
  sheetprefs: [],
  scanprefs: [],
  ownerprefs: [],
  lists: ["core.lists.kind.bank", "core.lists.kind.city", "core.lists.kind.expense_reason"],
  modules: [],
  ai: [
    "core.settings.ai.provider",
    "core.settings.ai.model",
    "core.settings.ai.base_url",
    "core.settings.ai.allow_confirm",
    "core.settings.ai.retention",
    "core.settings.ai.token_cap",
  ],
};

/** Country presets fill the profile; every field stays editable (custom). */
export const PRESETS: Record<"krg" | "iran", Omit<CountryProfile, "preset">> = {
  krg: {
    currency: "IQD",
    second_currency: "USD",
    calendar: "gregorian",
    weight_unit: "gram",
    mithqal_grams: decStr("5"),
    rounding_minor: intStr("250"),
    tax_rate_pct: decStr("0"),
    time_zone: "Asia/Baghdad",
  },
  iran: {
    currency: "IRR",
    second_currency: "USD",
    calendar: "jalali",
    weight_unit: "gram",
    mithqal_grams: decStr("4.608"),
    rounding_minor: intStr("1000"),
    tax_rate_pct: decStr("10"),
    time_zone: "Asia/Tehran",
  },
};

function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function useSave() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.settings.save");
  // Not mutate(patch, { onSuccess }): a saved section is re-keyed and remounted before that callback
  // would run, which drops it. The promise settles either way.
  const run = (patch: Parameters<typeof save.mutate>[0], done?: () => void) => {
    void save.mutateAsync(patch).then(
      () => {
        toast.add({ title: t("core.settings.saved_toast"), type: "success" });
        done?.();
      },
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  };
  return { run, pending: save.isPending, error: save.error };
}

function SaveBar({ onSave, pending, dirty }: { onSave: () => void; pending: boolean; dirty: boolean }) {
  const t = useT();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchKey(e, "save")) return;
      // Ctrl+S must never open the browser's "save page" on a form.
      e.preventDefault();
      if (dirty && !pending) onSave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="flex justify-end">
      <Button onClick={onSave} disabled={pending || !dirty} data-testid="settings-save">
        {t("core.common.save")}
        <Kbd className="hidden md:inline-flex">{KEYS.save.label}</Kbd>
      </Button>
    </div>
  );
}

/** Empty (= 01-01) or a real MM-DD day of a leap year. */
export function isMonthDay(s: string): boolean {
  if (s === "") return true;
  const m = /^(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return days !== undefined && day >= 1 && day <= days;
}

function CompanySection({ settings }: { settings: Settings }) {
  const example = useExample();
  const t = useT();
  const shop = useShop();
  const [v, setV] = useState<Company>(settings.company);
  const [tried, setTried] = useState(false);
  const [askNegative, setAskNegative] = useState(false);
  const save = useSave();
  const set = (k: keyof Company) => (val: string) => setV((s) => ({ ...s, [k]: val }));
  const nameError = tried && !v.name.trim() ? t("core.error.company.name_required") : null;
  const dirty = JSON.stringify(v) !== JSON.stringify(settings.company);
  const [liveList] = useLiveRates();
  const fiscalBad = !isMonthDay(v.fiscal_year_start ?? "");
  // The base currency first, then every code the company already quotes; nothing is hard-coded.
  const docCodes = [
    ...new Set(
      [
        settings.profile.currency,
        settings.profile.second_currency,
        ...settings.rates.map((r) => r.code),
        ...liveRateFiatCodes(liveList),
      ].filter((c) => c !== ""),
    ),
  ];
  return (
    <Panel title={t("core.settings.section.company")}>
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.settings.company.name")}
          value={v.name}
          onChange={set("name")}
          required
          error={nameError}
          testId="company-name"
          example={example("company")}
        />
        <TextField
          label={t("core.settings.company.legal_name")}
          value={v.legal_name}
          onChange={set("legal_name")}
          example={example("company")}
        />
        <TextField
          label={t("core.contact.tax_id")}
          value={v.tax_id}
          onChange={set("tax_id")}
          dir="ltr"
          example={t("core.example.tax_id")}
        />
        <TextField
          label={t("core.contact.phone")}
          type="tel"
          value={v.phone}
          onChange={set("phone")}
          example={t("core.example.phone")}
        />
        <TextField
          label={t("core.contact.city")}
          value={v.city}
          onChange={set("city")}
          example={t("core.example.city")}
        />
        <TextField
          label={t("core.contact.address")}
          value={v.address}
          onChange={set("address")}
          example={example("address")}
        />
      </div>
      {shop ? <ShopCompanyFields value={v} onChange={(patch) => setV((s) => ({ ...s, ...patch }))} /> : null}
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div data-pref="company.fiscal_year_start">
          <TextField
            label={t("core.settings.company.fiscal_year_start")}
            value={v.fiscal_year_start ?? "01-01"}
            onChange={set("fiscal_year_start")}
            dir="ltr"
            error={fiscalBad ? t("core.settings.company.fiscal_year_bad") : null}
            hint={shop ? t("core.years.start_hint") : undefined}
            testId="company-fiscal-year-start"
            example="01-01"
          />
        </div>
        <div data-pref="company.default_cash_box">
          <TextField
            label={t("core.settings.company.default_cash_box")}
            value={v.default_cash_box ?? ""}
            onChange={set("default_cash_box")}
            testId="company-default-cash-box"
            example={t("core.example.cash_box")}
          />
        </div>
        <div data-pref="company.default_doc_currency">
          <SelectField
            label={t("core.settings.company.default_doc_currency")}
            value={v.default_doc_currency ?? ""}
            onChange={set("default_doc_currency")}
            options={[
              {
                value: "",
                label: t("core.settings.company.doc_currency_base"),
              },
              ...docCodes.map((c) => ({ value: c, label: c })),
            ]}
            testId="company-default-doc-currency"
          />
        </div>
      </div>
      <label className="mt-4 flex items-center gap-2 text-small">
        <Switch
          checked={v.seller_required === true}
          onCheckedChange={(on) => setV((s) => ({ ...s, seller_required: on }))}
          data-testid="company-seller-required"
        />
        {t("core.settings.company.seller_required")}
      </label>
      <label className="mt-3 flex items-center gap-2 text-small">
        <Switch
          checked={v.approval_required === true}
          onCheckedChange={(on) => setV((s) => ({ ...s, approval_required: on }))}
          data-testid="company-approval-required"
        />
        {t("core.settings.company.approval_required")}
      </label>
      <p className="mt-1 text-caption text-muted-foreground">{t("core.settings.company.approval_required.hint")}</p>
      <div className="mt-3 max-w-60">
        <TextField
          label={t("core.settings.company.backdate_days")}
          value={v.backdate_days == null ? "" : String(v.backdate_days)}
          onChange={(x) => {
            const days = foldNumberText(x).replace(/\D/g, "").slice(0, 4);
            setV((s) => ({ ...s, backdate_days: days ? Math.min(Number(days), 3650) : null }));
          }}
          hint={t("core.settings.company.backdate_days.hint")}
          testId="company-backdate-days"
        />
      </div>
      <fieldset className="mt-6 rounded-lg border border-destructive/40 p-3">
        <legend className="px-1 text-caption font-medium text-destructive">{t("core.settings.company.risky")}</legend>
        <label className="flex items-center gap-2 text-small">
          <Switch
            checked={v.allow_negative_stock === true}
            onCheckedChange={(on) => (on ? setAskNegative(true) : setV((s) => ({ ...s, allow_negative_stock: false })))}
            data-testid="company-allow-negative-stock"
          />
          {t("core.settings.company.allow_negative_stock")}
        </label>
        <p className="mt-1 text-caption text-muted-foreground">{t("core.settings.company.negative_stock_warning")}</p>
      </fieldset>
      <Dialog open={askNegative} onOpenChange={setAskNegative}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("core.settings.company.allow_negative_stock")}</DialogTitle>
            <DialogDescription>{t("core.settings.company.negative_stock_confirm")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAskNegative(false)}>
              {t("core.common.cancel")}
            </Button>
            <Button
              variant="destructive"
              data-testid="company-negative-confirm"
              onClick={() => {
                setV((s) => ({ ...s, allow_negative_stock: true }));
                setAskNegative(false);
              }}
            >
              {t("core.settings.company.negative_stock_enable")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() => {
          setTried(true);
          const bad = fiscalBad || badEmail(v.email) || badWebsite(v.website);
          if (v.name.trim() && !bad) save.run({ section: "company", value: v });
        }}
      />
    </Panel>
  );
}

function CountrySection({ settings }: { settings: Settings }) {
  // Toman as a currency of its own belongs to the shop edition; the gold list stays as it was.
  const shop = useShop();
  const toman = shop ? ["IRT"] : [];
  const t = useT();
  const [v, setV] = useState<CountryProfile>(settings.profile);
  const save = useSave();
  const dirty = JSON.stringify(v) !== JSON.stringify(settings.profile);
  const mithqalBad = !isDecimal(v.mithqal_grams) || v.mithqal_grams.startsWith("-");
  const taxBad = !isDecimal(v.tax_rate_pct) || v.tax_rate_pct.startsWith("-");
  const roundBad = !/^\d+$/.test(v.rounding_minor);
  const zone = v.time_zone ?? (v.preset === "custom" ? "UTC" : PRESETS[v.preset].time_zone) ?? "UTC";
  const zoneBad = !isTimeZone(zone);
  // a shop's books are in one currency from the first entry on, so no preset changes it either
  const locked = settings.profile.currency_locked === true;
  const preset = (p: string) => {
    if (p === "krg" || p === "iran") setV({ preset: p, ...PRESETS[p], ...(locked ? { currency: v.currency } : {}) });
    else setV((s) => ({ ...s, preset: "custom" }));
  };
  const custom = (patch: Partial<CountryProfile>) => setV((s) => ({ ...s, ...patch, preset: "custom" }));
  return (
    <Panel title={t("core.settings.section.country")}>
      <p className="text-small text-muted-foreground">
        {t(shop ? "core.shop.country_hint" : "core.settings.country.hint")}
      </p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <SelectField
          label={t("core.settings.country.preset")}
          value={v.preset}
          onChange={preset}
          options={(["krg", "iran", "custom"] as const).map((p) => ({
            value: p,
            label: t(`core.settings.country.preset_${p}`),
          }))}
          testId="country-preset"
        />
        {locked ? (
          <TextField
            label={t("core.settings.country.currency")}
            hint={t("core.shop.currency_locked")}
            value={t(`kit.currency.${v.currency.toLowerCase() as "iqd" | "usd" | "irr" | "irt"}`)}
            onChange={() => {}}
            disabled
            testId="country-currency-locked"
          />
        ) : (
          <SelectField
            label={t("core.settings.country.currency")}
            value={v.currency}
            onChange={(c) => custom({ currency: c })}
            options={["IQD", "USD", "IRR", ...toman].map((c) => ({
              value: c,
              label: t(`kit.currency.${c.toLowerCase() as "iqd" | "usd" | "irr" | "irt"}`),
            }))}
          />
        )}
        <SelectField
          label={t("core.settings.country.second_currency")}
          value={v.second_currency}
          onChange={(c) => custom({ second_currency: c })}
          options={["USD", "IQD", "IRR", ...toman].map((c) => ({
            value: c,
            label: t(`kit.currency.${c.toLowerCase() as "iqd" | "usd" | "irr" | "irt"}`),
          }))}
        />
        <SelectField
          label={t("core.settings.country.calendar")}
          value={v.calendar}
          onChange={(c) => custom({ calendar: c as CountryProfile["calendar"] })}
          options={(["gregorian", "jalali"] as const).map((c) => ({
            value: c,
            label: t(`core.settings.country.calendar_${c}`),
          }))}
        />
        {shop ? null : (
          <>
            <SelectField
              label={t("core.settings.country.weight_unit")}
              value={v.weight_unit}
              onChange={(c) => custom({ weight_unit: c as CountryProfile["weight_unit"] })}
              options={(["gram", "mithqal"] as const).map((c) => ({
                value: c,
                label: t(`core.settings.country.weight_${c}`),
              }))}
            />
            <TextField
              label={t("core.settings.country.mithqal_grams")}
              value={v.mithqal_grams}
              onChange={(x) => custom({ mithqal_grams: x as CountryProfile["mithqal_grams"] })}
              inputMode="decimal"
              dir="ltr"
              error={mithqalBad ? t("core.validation.number") : null}
            />
          </>
        )}
        <TextField
          label={t("core.settings.country.rounding")}
          hint={t("core.settings.country.rounding_hint")}
          value={v.rounding_minor}
          onChange={(x) => custom({ rounding_minor: x as CountryProfile["rounding_minor"] })}
          inputMode="numeric"
          dir="ltr"
          error={roundBad ? t("core.validation.number") : null}
        />
        <TextField
          label={t("core.settings.country.tax_rate")}
          value={v.tax_rate_pct}
          onChange={(x) => custom({ tax_rate_pct: x as CountryProfile["tax_rate_pct"] })}
          inputMode="decimal"
          dir="ltr"
          error={taxBad ? t("core.validation.number") : null}
        />
        <TextField
          label={t("core.settings.country.time_zone")}
          hint={t("core.settings.country.time_zone_hint")}
          value={zone}
          onChange={(x) => custom({ time_zone: x.trim() })}
          dir="ltr"
          error={zoneBad ? t("core.settings.country.time_zone_bad") : null}
        />
      </div>
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() =>
          mithqalBad || taxBad || roundBad || zoneBad ? undefined : save.run({ section: "profile", value: v })
        }
      />
    </Panel>
  );
}

function NumberingSection({ settings }: { settings: Settings }) {
  const t = useT();
  const fmt = useFormat();
  const [rules, setRules] = useState<NumberingRule[]>(settings.numbering);
  const save = useSave();
  const dirty = JSON.stringify(rules) !== JSON.stringify(settings.numbering);
  const set = (i: number, patch: Partial<NumberingRule>) =>
    setRules((rs) => rs.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const bad = rules.some((r) => !/^\d+$/.test(r.next) || r.padding < 1 || r.padding > 10);
  return (
    <>
      <Panel title={t("core.settings.section.numbering")}>
        <p className="text-small text-muted-foreground">{t("core.settings.numbering.hint")}</p>
        <div className="overflow-x-auto">
          <Table className="min-w-[36rem]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("core.money.kind")}</TableHead>
                <TableHead>{t("core.settings.numbering.prefix")}</TableHead>
                <TableHead>{t("core.settings.numbering.next")}</TableHead>
                <TableHead>{t("core.settings.numbering.padding")}</TableHead>
                <TableHead>{t("core.settings.numbering.preview")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((r, i) => (
                <TableRow key={r.doc_type}>
                  <TableCell className="font-medium">{t(`core.doc_type.${r.doc_type}`)}</TableCell>
                  <TableCell>
                    <Input
                      example={t("core.example.num_prefix")}
                      aria-label={t("core.settings.numbering.prefix")}
                      dir="ltr"
                      value={r.prefix}
                      onChange={(e) => set(i, { prefix: e.target.value })}
                      className="w-24"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={t("core.settings.numbering.next")}
                      aria-invalid={/^\d+$/.test(r.next) ? undefined : true}
                      dir="ltr"
                      inputMode="numeric"
                      value={r.next}
                      onChange={(e) =>
                        set(i, {
                          next: e.target.value as NumberingRule["next"],
                        })
                      }
                      className="w-28"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={t("core.settings.numbering.padding")}
                      dir="ltr"
                      inputMode="numeric"
                      value={String(r.padding)}
                      onChange={(e) =>
                        set(i, {
                          padding: Number.parseInt(e.target.value || "0", 10) || 0,
                        })
                      }
                      className="w-20"
                    />
                  </TableCell>
                  <TableCell>
                    <bdi dir="ltr" className="rounded bg-muted px-2 py-0.5 font-mono text-small">
                      {r.prefix}
                      {fmt.digits(r.next.padStart(Math.max(1, Math.min(10, r.padding)), "0"))}
                    </bdi>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {bad ? (
          <p role="alert" className="text-small text-destructive">
            {t("core.validation.fix_errors")}
          </p>
        ) : null}
        <SaveBar
          dirty={dirty}
          pending={save.pending}
          onSave={() => (bad ? undefined : save.run({ section: "numbering", value: rules }))}
        />
      </Panel>
      <DocDescriptions />
    </>
  );
}

const PRINT_FLAGS = [
  "auto_print",
  "auto_print_invoices",
  "auto_print_receipts",
  "show_balance",
  "show_notes",
  "show_reference",
  "show_signatures",
  "show_tax_id",
] as const;

function PrintSection({ settings }: { settings: Settings }) {
  const t = useT();
  const [v, setV] = useState<PrintSettings>(settings.print);
  const save = useSave();
  const headerId = useId();
  const footerId = useId();
  const [pin, setPin] = useState("");
  const pinId = useId();
  const dirty = JSON.stringify(v) !== JSON.stringify(settings.print) || pin !== "";
  const set = (patch: Partial<PrintSettings>) => setV((s) => ({ ...s, ...patch }));
  return (
    <Panel title={t("core.settings.section.print")}>
      <p className="text-small text-muted-foreground">{t("core.settings.print.hint")}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <SelectField
          label={t("core.print.paper")}
          value={v.paper}
          onChange={(p) => set({ paper: PAPERS.find((x) => x === p) ?? "A4" })}
          options={PAPERS.map((p) => ({ value: p, label: p }))}
          testId="print-paper"
        />
        <SelectField
          label={t("core.print.copies")}
          value={String(v.copies)}
          onChange={(n) => set({ copies: Number(n) })}
          options={["1", "2", "3", "4", "5"].map((n) => ({
            value: n,
            label: n,
          }))}
        />
        <label className="flex flex-col gap-1 text-small" htmlFor={headerId}>
          {t("core.settings.print.header_note")}
          <Textarea
            id={headerId}
            dir="auto"
            maxLength={200}
            value={v.header_note}
            onChange={(e) => set({ header_note: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-small" htmlFor={footerId}>
          {t("core.settings.print.footer_note")}
          <Textarea
            id={footerId}
            dir="auto"
            maxLength={300}
            value={v.footer_note}
            onChange={(e) => set({ footer_note: e.target.value })}
            data-testid="print-footer-note"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-small" htmlFor={pinId}>
          {t("core.settings.print.lock")}
          <Input
            id={pinId}
            type="password"
            autoComplete="new-password"
            maxLength={40}
            value={pin}
            placeholder={v.lock ? "••••••" : ""}
            onChange={(e) => setPin(e.target.value)}
            data-testid="print-lock"
          />
          <span className="text-caption text-muted-foreground">{t("core.settings.print.lock_hint")}</span>
        </label>
        {v.lock ? (
          <Button variant="outline" onClick={() => set({ lock: "" })}>
            {t("core.settings.print.lock_remove")}
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {PRINT_FLAGS.map((k) => (
          <label key={k} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-small">
            {t(`core.settings.print.${k}`)}
            <Switch checked={v[k]} onCheckedChange={(on) => set({ [k]: on })} />
          </label>
        ))}
      </div>
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={async () => {
          const lock = pin ? await hashPrintLock(pin) : v.lock;
          save.run({ section: "print", value: { ...v, lock } });
          setPin("");
        }}
      />
    </Panel>
  );
}

function SidePanel({
  title,
  onClose,
  children,
  testId,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId: string;
}) {
  const t = useT();
  const dir = dirOf(useLocale());
  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent
        dir={dir}
        side={dir === "rtl" ? "left" : "right"}
        closeLabel={t("kit.close")}
        className="overflow-y-auto data-[side=left]:w-full data-[side=left]:sm:max-w-sm data-[side=right]:w-full data-[side=right]:sm:max-w-sm"
        data-testid={testId}
      >
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b pb-2 text-small">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-end font-medium">{children}</dd>
    </div>
  );
}

function UsersSection({ settings }: { settings: Settings }) {
  const t = useT();
  const dt = useDynamicT();
  const stamp = useStamp();
  const save = useSave();
  const [openId, setOpenId] = useState<string | null>(null);
  const open = settings.users.find((u) => u.id === openId);
  // ?view=create: bring the invite form into view with the cursor in its first field
  const createView = (useSearch({ strict: false }) as { view?: string }).view === "create";
  useEffect(() => {
    if (!createView) return;
    const field = document.getElementById("invite-email");
    field?.scrollIntoView?.({ block: "center" });
    field?.focus();
  }, [createView]);
  const shop = useShop();
  const roleName = (u: User) =>
    shop ? t(`shell.user.role_${staffRole(u.roles)}`) : dt(`core.settings.role.${u.role_id}`);
  const permissions = (roleId: string) => settings.roles.find((r) => r.id === roleId)?.permissions ?? [];
  const toggle = (u: User, active: boolean) => save.run({ section: "user", value: { ...u, active } });
  const activeSwitch = (u: User) => (
    <Switch
      checked={u.active}
      disabled={u.role_id === "owner" || save.pending}
      onCheckedChange={(on) => toggle(u, on)}
      aria-label={t("core.settings.users.active_for", { name: u.name })}
    />
  );
  const chips = (roleId: string) => (
    <div className="flex flex-wrap gap-1.5">
      {permissions(roleId).map((p) => (
        <StatusChip key={p} tone="info">
          {dt(`core.settings.permission.${p}`)}
        </StatusChip>
      ))}
    </div>
  );
  return (
    <>
      <Panel title={t("core.settings.section.users")}>
        <div className="overflow-x-auto" data-view="list">
          <Table data-testid="users-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t("core.contact.name")}</TableHead>
                <TableHead>{t("core.settings.users.username")}</TableHead>
                <TableHead>{t("core.settings.users.role")}</TableHead>
                <TableHead className="hidden xl:table-cell">{t("core.settings.users.last_login")}</TableHead>
                <TableHead className="text-end">{t("core.settings.users.active")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {settings.users.map((u) => (
                <TableRow key={u.id} data-state={u.id === openId ? "selected" : undefined}>
                  <TableCell className="font-medium">
                    <Button variant="link" size="sm" className="px-0" onClick={() => setOpenId(u.id)}>
                      {u.name}
                    </Button>
                  </TableCell>
                  <TableCell>
                    <bdi dir="ltr">{u.username}</bdi>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{roleName(u)}</Badge>
                  </TableCell>
                  <TableCell className="hidden xl:table-cell">
                    {u.last_login ? stamp(u.last_login) : t("core.common.none")}
                  </TableCell>
                  <TableCell className="text-end">{activeSwitch(u)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-small text-muted-foreground">{t("core.settings.users.limits")}</p>
      </Panel>
      <InviteUser />
      <ImportStaff />
      {shop ? null : (
        <Panel title={t("core.settings.users.roles")}>
          <div className="grid gap-3 md:grid-cols-2">
            {settings.roles.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 rounded-lg border p-3">
                <span className="font-medium">{dt(`core.settings.role.${r.id}`)}</span>
                {chips(r.id)}
              </div>
            ))}
          </div>
        </Panel>
      )}
      {open ? (
        <SidePanel title={open.name} onClose={() => setOpenId(null)} testId="user-panel">
          <dl className="flex flex-col gap-2">
            <Fact label={t("core.settings.users.username")}>
              <bdi dir="ltr">{open.username}</bdi>
            </Fact>
            <Fact label={t("core.settings.users.role")}>{roleName(open)}</Fact>
            <Fact label={t("core.settings.users.last_login")}>
              {open.last_login ? stamp(open.last_login) : t("core.common.none")}
            </Fact>
            <Fact label={t("core.settings.users.active")}>{activeSwitch(open)}</Fact>
          </dl>
          {shop ? null : chips(open.role_id)}
          {shop && open.role_id !== "owner" ? <RemoveStaff user={open} onRemoved={() => setOpenId(null)} /> : null}
          {open.role_id === "owner" ? null : (
            <UserAccess
              key={`${open.id}:${open.roles.join()}`}
              user={open}
              pending={save.pending}
              onSave={(value) => save.run({ section: "user", value })}
            />
          )}
          {open.role_id === "owner" ? null : <ResetPassword key={`reset:${open.id}`} user={open} />}
        </SidePanel>
      ) : null}
    </>
  );
}

function DevicesSection({ settings }: { settings: Settings }) {
  const t = useT();
  const stamp = useStamp();
  const icon = { web: Monitor, desktop: Laptop, android: Smartphone } as const;
  const [openId, setOpenId] = useState<string | null>(null);
  const open = settings.devices.find((d) => d.id === openId);
  const toast = useToast();
  const errorText = useErrorText();
  const revoke = useCoreMutation("core.device.revoke");
  const signOut = (id: string) => {
    void revoke.mutateAsync({ id }).then(
      () => {
        toast.add({ title: t("core.settings.devices.signed_out"), type: "success" });
        setOpenId(null);
      },
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  };
  return (
    <Panel title={t("core.settings.section.devices")}>
      <p className="text-small text-muted-foreground">{t("core.settings.devices.hint")}</p>
      <div className="overflow-x-auto">
        <Table data-testid="devices-list">
          <TableHeader>
            <TableRow>
              <TableHead>{t("core.contact.name")}</TableHead>
              <TableHead>{t("core.settings.devices.type")}</TableHead>
              <TableHead>{t("core.settings.devices.last_seen")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {settings.devices.map((d) => {
              const Icon = icon[d.platform];
              return (
                <TableRow key={d.id} data-state={d.id === openId ? "selected" : undefined}>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-2">
                      <Icon aria-hidden className="size-4 text-muted-foreground" />
                      <Button variant="link" size="sm" className="px-0" onClick={() => setOpenId(d.id)}>
                        {d.name}
                      </Button>
                      {d.current ? <StatusChip tone="profit">{t("core.settings.devices.current")}</StatusChip> : null}
                    </span>
                  </TableCell>
                  <TableCell>{t(`core.settings.devices.platform_${d.platform}`)}</TableCell>
                  <TableCell>{stamp(d.last_seen)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {open ? (
        <SidePanel title={open.name} onClose={() => setOpenId(null)} testId="device-panel">
          <dl className="flex flex-col gap-2">
            <Fact label={t("core.settings.devices.type")}>{t(`core.settings.devices.platform_${open.platform}`)}</Fact>
            <Fact label={t("core.settings.devices.last_seen")}>{stamp(open.last_seen)}</Fact>
          </dl>
          {open.current ? (
            <p className="text-small text-muted-foreground">{t("core.settings.devices.current_hint")}</p>
          ) : (
            <Button
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() => signOut(open.id)}
              data-testid="device-sign-out"
            >
              {t("core.settings.devices.sign_out")}
            </Button>
          )}
        </SidePanel>
      ) : null}
    </Panel>
  );
}

/** The server takes 8 MB per call; the file travels inside it as one string. */
export const MAX_RESTORE_BYTES = 48 * 1024 * 1024;

export function saveFile(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/x-ndjson;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Records in a backup file, or null when the text is not one. */
export function backupRows(content: string): number | null {
  const [head = "", ...lines] = content.trim().split("\n");
  const rows = lines.filter((line) => !line.startsWith('{"table":"_file"'));
  try {
    return (JSON.parse(head) as { format?: string }).format === "sotun-backup/1" ? rows.length : null;
  } catch {
    return null;
  }
}

/** Exchange rates (Tahesab currency rates) in units of the base currency; a dated row starts a new rate
 * from that day, so one currency can keep a history. */
function RatesSection({ settings }: { settings: Settings }) {
  const t = useT();
  const stamp = useStamp();
  const save = useSave();
  const toast = useToast();
  const errorText = useErrorText();
  const refresh = useCoreMutation("core.rates.fetch");
  const saved = settings.rates.map((r) => ({
    code: r.code,
    rate: r.rate,
    buy_rate: r.buy_rate ?? "",
    sell_rate: r.sell_rate ?? "",
    date: r.date ?? "",
  }));
  const [rows, setRows] = useState(saved);
  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);
  const codes = rows.map((r) => `${r.code.trim().toUpperCase()}@${r.date}`);
  const bad =
    rows.some((r) => !r.code.trim() || !isDecimal(r.rate) || Number(r.rate) <= 0) ||
    rows.some((r) => [r.buy_rate, r.sell_rate].some((x) => x !== "" && (!isDecimal(x) || Number(x) <= 0))) ||
    new Set(codes).size !== codes.length;
  const patch = (i: number, p: Partial<(typeof saved)[number]>) =>
    setRows((all) => all.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <Panel title={t("core.settings.section.rates")}>
      <p className="text-small text-muted-foreground">
        {t("core.settings.rates.hint")} ({settings.profile.currency})
      </p>
      {rows.map((r, i) => (
        <div
          key={i}
          className="flex flex-wrap items-end gap-2"
          data-testid="rate-row"
          data-view={i === 0 ? "prices" : undefined}
        >
          <TextField
            example={t("core.example.cur_code")}
            className="w-32"
            label={t("core.settings.rates.code")}
            value={r.code}
            onChange={(x) => patch(i, { code: x.toUpperCase() })}
            dir="ltr"
          />
          <TextField
            className="w-48"
            label={t("core.settings.rates.rate")}
            value={r.rate}
            onChange={(x) => patch(i, { rate: x })}
            inputMode="decimal"
            dir="ltr"
            error={r.rate && (!isDecimal(r.rate) || Number(r.rate) <= 0) ? t("core.validation.number") : null}
          />
          <TextField
            className="w-32"
            label={t("core.settings.rates.buy")}
            value={r.buy_rate}
            onChange={(x) => patch(i, { buy_rate: x })}
            inputMode="decimal"
            dir="ltr"
            error={
              r.buy_rate && (!isDecimal(r.buy_rate) || Number(r.buy_rate) <= 0) ? t("core.validation.number") : null
            }
          />
          <TextField
            className="w-32"
            label={t("core.settings.rates.sell")}
            value={r.sell_rate}
            onChange={(x) => patch(i, { sell_rate: x })}
            inputMode="decimal"
            dir="ltr"
            error={
              r.sell_rate && (!isDecimal(r.sell_rate) || Number(r.sell_rate) <= 0) ? t("core.validation.number") : null
            }
          />
          <TextField
            className="w-44"
            label={t("core.settings.rates.date")}
            type="date"
            value={r.date}
            onChange={(x) => patch(i, { date: x })}
          />
          <span className="min-h-touch flex-1 self-center text-small text-muted-foreground">
            {settings.rates[i]?.at && settings.rates[i]?.code === r.code ? stamp(settings.rates[i].at as string) : ""}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("core.settings.rates.remove")}
            onClick={() => setRows((all) => all.filter((_, j) => j !== i))}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        className="self-start"
        onClick={() => setRows((all) => [...all, { code: "", rate: "", buy_rate: "", sell_rate: "", date: "" }])}
        data-testid="rate-add"
      >
        {t("core.settings.rates.add")}
      </Button>
      <Button
        variant="outline"
        className="self-start"
        disabled={dirty || rows.length === 0 || refresh.isPending}
        data-testid="rates-online"
        onClick={() =>
          void refresh.mutateAsync({}).then(
            (r) =>
              toast.add({
                title: r.missing.length
                  ? `${t("core.settings.rates.online_done")} (${r.missing.join(", ")}: ${t("core.settings.rates.online_missing")})`
                  : t("core.settings.rates.online_done"),
                type: "success",
              }),
            (e) => toast.add({ title: errorText(e), type: "error" }),
          )
        }
      >
        {t("core.settings.rates.online")}
      </Button>
      <p className="text-small text-muted-foreground">{t("core.settings.rates.online_hint")}</p>
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() =>
          bad
            ? undefined
            : save.run({
                section: "rates",
                value: rows.map((r) => ({
                  code: r.code,
                  rate: r.rate,
                  ...(r.buy_rate ? { buy_rate: r.buy_rate } : {}),
                  ...(r.sell_rate ? { sell_rate: r.sell_rate } : {}),
                  ...(r.date ? { date: r.date } : {}),
                })),
              })
        }
      />
    </Panel>
  );
}

function BackupSection({ settings }: { settings: Settings }) {
  const t = useT();
  const f = useFormat();
  const stamp = useStamp();
  const toast = useToast();
  const errorText = useErrorText();
  const backup = useCoreMutation("core.backup.run");
  const fetchKept = useCoreMutation("core.backup.get");
  const save = useSave();
  const [v, setV] = useState(settings.backup);
  const dirty =
    v.auto !== settings.backup.auto ||
    v.keep_count !== settings.backup.keep_count ||
    v.interval_hours !== settings.backup.interval_hours;
  const keepBad = !Number.isInteger(v.keep_count) || v.keep_count < 1 || v.keep_count > 100;
  const everyBad = !Number.isInteger(v.interval_hours) || v.interval_hours < 1 || v.interval_hours > 168;
  const picker = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PickedBackup | null>(null);
  const [password, setPassword] = useState("");
  const [label, setLabel] = useState("");
  const passwordBad = password !== "" && password.length < 8;
  const last = backup.data?.last_backup ?? settings.backup.last_backup;
  const lastAuto = settings.backup.last_auto;
  const lastError = settings.backup.last_error;
  const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const run = () => {
    if (passwordBad) return;
    void backup
      .mutateAsync({
        ...(password ? { password } : {}),
        ...(label.trim() ? { label: label.trim() } : {}),
      })
      .then((file) => {
        saveFile(file.file_name, file.content);
        toast.add({
          title: t("core.settings.backup.done_named", {
            name: file.file_name,
            size: f.number(Math.max(1, Math.ceil(file.content.length / 1024))),
          }),
          type: "success",
        });
      }, failed);
  };
  const download = (name: string) => {
    void fetchKept.mutateAsync({ name }).then((file) => saveFile(file.file_name, file.content), failed);
  };
  const open = (name: string, content: string, tooBig: boolean) => {
    const sealed = content.startsWith("sotun-seal/1\n");
    if (!sealed && backupRows(content) === null) {
      const key = tooBig ? "core.settings.restore.too_big" : "core.error.backup.invalid";
      toast.add({ title: t(key), type: "error" });
      return;
    }
    setPicked({ name, content, sealed });
  };
  const pick = async (file: File) => {
    const tooBig = file.size > MAX_RESTORE_BYTES;
    open(file.name, tooBig ? "" : await file.text(), tooBig);
  };
  /** A copy the server kept goes through the same confirmation as a picked file. */
  const restoreKept = (name: string) => {
    void fetchKept.mutateAsync({ name }).then((file) => open(file.file_name, file.content, false), failed);
  };
  const restored = (done: RestoreResult) => {
    saveFile(done.previous_name, done.previous);
    setPicked(null);
    toast.add({ title: t("core.settings.restore.done"), type: "success" });
  };
  const shop = useShop();
  return (
    <>
      {shop ? <ZhmeryarImportCard /> : null}
      <Panel title={t("core.settings.section.backup")}>
        {shop ? <BackupSafety backup={settings.backup} /> : null}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
          <div className="flex flex-col">
            {shop ? null : (
              <>
                <span className="text-small text-muted-foreground">{t("core.settings.backup.last")}</span>
                <span className="font-medium">{last ? stamp(last) : t("core.common.none")}</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={backup.isPending}
              onClick={run}
              data-testid="backup-now"
              data-view="create"
            >
              <DatabaseBackup aria-hidden />
              {t(shop ? "core.sms.backup.copy" : "core.settings.backup.now")}
            </Button>
            <Button variant="outline" onClick={() => picker.current?.click()} data-view="restore">
              {t("core.settings.restore.open")}
            </Button>
            <input
              ref={picker}
              type="file"
              accept=".ndjson,.sealed"
              className="hidden"
              data-testid="restore-file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void pick(file);
              }}
            />
          </div>
        </div>
        <p className="text-small text-muted-foreground">{t("core.settings.backup.hint")}</p>
        <ExcelExportPanel />
        <ExcelImportPanel />
        <TextField
          example={t("core.example.backup_label")}
          className="max-w-sm"
          label={t("core.settings.backup.label")}
          hint={t("core.settings.backup.label_hint")}
          value={label}
          onChange={setLabel}
          data-testid="backup-label"
        />
        <div data-view="encryption" className="max-w-sm">
          <TextField
            type="password"
            dir="ltr"
            label={t("core.settings.backup.password")}
            hint={t("core.settings.backup.password_hint")}
            value={password}
            onChange={setPassword}
            error={passwordBad ? t("core.settings.backup.password_short") : null}
            data-testid="backup-password"
          />
        </div>
        <label className="flex min-h-touch items-center justify-between gap-3">
          <span className="flex flex-col">
            <span className="font-medium">{t("core.settings.backup.auto")}</span>
            <span className="text-small text-muted-foreground">{t("core.settings.backup.auto_hint")}</span>
          </span>
          <Switch checked={v.auto} onCheckedChange={(on) => setV((s) => ({ ...s, auto: on }))} />
        </label>
        <div className="flex flex-wrap gap-3">
          <TextField
            className="md:w-48"
            label={t("core.settings.backup.interval")}
            value={String(v.interval_hours)}
            onChange={(x) =>
              setV((s) => ({
                ...s,
                interval_hours: Number.parseInt(x || "0", 10) || 0,
              }))
            }
            inputMode="numeric"
            dir="ltr"
            error={everyBad ? t("core.validation.number") : null}
            testId="backup-interval"
          />
          <TextField
            className="md:w-48"
            label={t("core.settings.backup.keep_count")}
            value={String(v.keep_count)}
            onChange={(x) =>
              setV((s) => ({
                ...s,
                keep_count: Number.parseInt(x || "0", 10) || 0,
              }))
            }
            inputMode="numeric"
            dir="ltr"
            error={keepBad ? t("core.validation.number") : null}
            testId="backup-keep-count"
          />
        </div>
        <div className="flex flex-col gap-1 text-small text-muted-foreground" data-testid="backup-status">
          <span>
            {t("core.settings.backup.last_auto")}: {lastAuto ? stamp(lastAuto) : t("core.common.none")}
          </span>
          {lastError ? (
            <span className="text-destructive" data-testid="backup-last-error">
              {t("core.settings.backup.last_error", { why: lastError })}
            </span>
          ) : null}
          {settings.backup.folder ? (
            <span dir="ltr" className="break-all text-start">
              {t("core.settings.backup.folder")}: {settings.backup.folder}
            </span>
          ) : null}
        </div>
        <SaveBar
          dirty={dirty}
          pending={save.pending}
          onSave={() => (keepBad || everyBad ? undefined : save.run({ section: "backup", value: v }))}
        />
        <div className="flex flex-col gap-2" data-testid="backup-files" data-view="emergency">
          <span className="text-small font-medium">{t("core.settings.backup.files")}</span>
          {settings.backup.files?.length ? null : (
            <span className="text-small text-muted-foreground">{t("core.common.none")}</span>
          )}
          {(settings.backup.files ?? []).map((file) => (
            <div key={file.name} className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
              <span className="flex-1">
                {stamp(file.at)}
                {shop ? (
                  <span className="ms-2 text-small text-muted-foreground">
                    {t("core.sms.backup.size", { size: f.number(Math.max(1, Math.ceil(file.bytes / 1024))) })}
                  </span>
                ) : null}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={fetchKept.isPending}
                onClick={() => download(file.name)}
                aria-label={`${t("core.settings.backup.download")} ${stamp(file.at)}`}
              >
                {t("core.settings.backup.download")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={fetchKept.isPending}
                onClick={() => restoreKept(file.name)}
                aria-label={`${t("core.settings.backup.restore_kept")} ${stamp(file.at)}`}
                data-testid="backup-restore-kept"
              >
                {t("core.settings.backup.restore_kept")}
              </Button>
            </div>
          ))}
        </div>
        {shop ? <BackupExtras /> : null}
        <RestoreDialog
          key={picked?.name ?? "none"}
          picked={picked}
          onClose={() => setPicked(null)}
          onDone={restored}
          testPrefix="restore"
          canAcceptUnverified
        />
      </Panel>
    </>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  testId?: string;
}) {
  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label={label} data-testid={testId}>
      <span className="text-small font-medium">{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Button
            key={o.value}
            role="radio"
            aria-checked={o.value === value}
            variant={o.value === value ? "default" : "outline"}
            onClick={() => onChange(o.value)}
            className="min-h-touch md:min-h-0"
          >
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

function AttachmentsSection({ settings }: { settings: Settings }) {
  const t = useT();
  const save = useSave();
  const [v, setV] = useState(settings.attachments);
  const dirty = v.max_mb !== settings.attachments.max_mb || v.max_files !== settings.attachments.max_files;
  const mbBad = !Number.isInteger(v.max_mb) || v.max_mb < 1 || v.max_mb > 25;
  const filesBad = !Number.isInteger(v.max_files) || v.max_files < 1 || v.max_files > 50;
  return (
    <Panel title={t("core.settings.section.attachments")}>
      <p className="text-small text-muted-foreground">{t("core.settings.attachments.hint")}</p>
      <div className="flex flex-wrap gap-3">
        <TextField
          className="md:w-48"
          label={t("core.settings.attachments.max_mb")}
          value={String(v.max_mb)}
          onChange={(x) => setV((s) => ({ ...s, max_mb: Number.parseInt(x || "0", 10) || 0 }))}
          inputMode="numeric"
          dir="ltr"
          error={mbBad ? t("core.validation.number") : null}
          testId="attachments-max-mb"
        />
        <TextField
          className="md:w-48"
          label={t("core.settings.attachments.max_files")}
          value={String(v.max_files)}
          onChange={(x) =>
            setV((s) => ({
              ...s,
              max_files: Number.parseInt(x || "0", 10) || 0,
            }))
          }
          inputMode="numeric"
          dir="ltr"
          error={filesBad ? t("core.validation.number") : null}
          testId="attachments-max-files"
        />
      </div>
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() => (mbBad || filesBad ? undefined : save.run({ section: "attachments", value: v }))}
      />
    </Panel>
  );
}

function AppearanceSection() {
  const t = useT();
  const locale = useLocale();
  const digits = useDigitSet();
  const [uiMode, setUiMode] = useUiMode();
  const toast = useToast();
  const navigate = useNavigate();
  const { lang, focus } = useSearch({ strict: false }) as {
    lang?: string;
    focus?: string;
  };
  const wallpaperRef = useRef<HTMLDivElement>(null);
  const widgetsRef = useRef<HTMLDivElement>(null);
  // `?lang=xx` (menu: program language) switches the UI language at once, says so, and drops the param.
  useEffect(() => {
    if (!lang) return;
    const strip = () =>
      navigate({
        to: "/settings/$section",
        params: { section: "appearance" },
        search: {},
        replace: true,
      });
    if (!isLocale(lang)) {
      toast.add({
        title: t("core.settings.appearance.language_unavailable"),
        type: "error",
      });
      void strip();
      return;
    }
    if (lang !== locale) {
      setAppLocale(lang);
      return;
    }
    toast.add({
      title: t("core.settings.appearance.language_switched", {
        language: t(`shell.lang.${lang}`),
      }),
    });
    void strip();
  }, [lang, locale, navigate, t, toast]);
  // `?focus=wallpaper|widgets` (menu) scrolls to that panel and rings it for a moment.
  useEffect(() => {
    const el = focus === "wallpaper" ? wallpaperRef.current : focus === "widgets" ? widgetsRef.current : null;
    if (!el) return;
    el.scrollIntoView?.({ block: "center", behavior: "smooth" });
    el.classList.add(...HIGHLIGHT);
    const timer = setTimeout(() => el.classList.remove(...HIGHLIGHT), 2500);
    return () => {
      clearTimeout(timer);
      el.classList.remove(...HIGHLIGHT);
    };
  }, [focus]);
  return (
    <>
      <Panel title={t("core.settings.section.appearance")}>
        <PrefCheck
          name={EXAMPLE_HINTS_PREF}
          label={t("core.settings.example_hints.label")}
          hint={t("core.settings.example_hints.hint")}
          fallback
        />
        <Segmented
          label={t("core.settings.ui_mode.label")}
          value={uiMode}
          options={[
            { value: "simple", label: t("core.settings.ui_mode.simple") },
            { value: "advanced", label: t("core.settings.ui_mode.advanced") },
          ]}
          onChange={setUiMode}
          testId="settings-ui-mode"
        />
        <p className="text-small text-muted-foreground">{t("core.settings.ui_mode.hint")}</p>
        <Segmented<Locale>
          label={t("shell.prefs.language")}
          value={locale}
          options={locales.map((l) => ({
            value: l,
            label: t(`shell.lang.${l}`),
          }))}
          onChange={(l) => setAppLocale(l)}
          testId="settings-language"
        />
        <Segmented<DigitSet>
          label={t("shell.prefs.digits")}
          value={digits}
          options={[
            { value: "native", label: t("shell.prefs.digits_native") },
            { value: "latn", label: t("shell.prefs.digits_latin") },
          ]}
          onChange={setDigitSet}
          testId="settings-digits"
        />
        <p className="text-small text-muted-foreground">{t("core.settings.appearance.theme_hint")}</p>
        <label className="flex items-center justify-between gap-3 text-small">
          <span>{t("core.settings.alerts.cheque_days")}</span>
          <Input
            type="number"
            min={0}
            max={365}
            className="w-24"
            data-testid="settings-cheque-days"
            defaultValue={getChequeAlertDays()}
            onChange={(e) => setChequeAlertDays(Number(e.target.value))}
          />
        </label>
        <ClockCheck />
      </Panel>
      <div
        ref={wallpaperRef}
        data-testid="settings-wallpaper"
        data-focused={focus === "wallpaper" ? "true" : undefined}
      >
        <Panel title={t("core.settings.appearance.wallpaper_title")}>
          <WallpaperPanel />
        </Panel>
      </div>
      <div ref={widgetsRef} data-testid="settings-widgets" data-focused={focus === "widgets" ? "true" : undefined}>
        <Panel title={t("core.settings.appearance.widgets_title")}>
          <p className="text-small text-muted-foreground">{t("core.settings.appearance.widgets_hint")}</p>
          <Button
            variant="outline"
            className="self-start"
            data-testid="settings-widgets-reset"
            onClick={() => {
              resetHomeLayout();
              toast.add({
                title: t("core.settings.appearance.widgets_reset_done"),
              });
            }}
          >
            {t("core.home.widgets_reset")}
          </Button>
        </Panel>
      </div>
    </>
  );
}
/** Compares this device clock with the server clock (HTTP Date header); document dates come from the device. */
function ClockCheck() {
  const t = useT();
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const run = async () => {
    try {
      const res = await fetch(window.location.origin + "/", {
        method: "HEAD",
        cache: "no-store",
      });
      const drift = clockDriftSeconds(res.headers.get("date"));
      if (drift === null) throw new Error("no date");
      const bad = Math.abs(drift) > 120;
      setMsg(
        bad
          ? {
              text: t("core.settings.clock.off", {
                minutes: String(Math.round(Math.abs(drift) / 60)),
              }),
              bad,
            }
          : {
              text: t("core.settings.clock.ok", {
                seconds: String(Math.abs(drift)),
              }),
              bad,
            },
      );
    } catch {
      setMsg({ text: t("core.settings.clock.error"), bad: true });
    }
  };
  return (
    <div className="flex flex-col gap-1 text-small">
      <Button type="button" variant="outline" onClick={run} data-testid="settings-clock-check">
        {t("core.settings.clock.check")}
      </Button>
      {msg ? (
        <p
          role="status"
          data-testid="settings-clock-result"
          className={msg.bad ? "text-destructive" : "text-muted-foreground"}
        >
          {msg.text}
        </p>
      ) : null}
    </div>
  );
}

const CORE_LISTS: readonly ListKind[] = ["bank", "city", "expense_reason", "section"];
const GOLD_LISTS: readonly ListKind[] = ["made_name", "colour", "ring_size", "showcase", "lab"];

/** A menu leaf opens one list (?kind=...); an unknown or not-enabled kind falls back to the first list. */
export function listKindOf(raw: unknown, kinds: readonly ListKind[]): ListKind | null {
  return typeof raw === "string" ? (kinds.find((k) => k === raw) ?? null) : null;
}

/** Master lists: the names the forms suggest. Gold lists show only with the gold module on. */
function ListsSection() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const registry = useModules();
  const items = useCoreQuery("core.list.list", {});
  const save = useCoreMutation("core.list.save");
  const remove = useCoreMutation("core.list.delete");
  const [ask, askDialog] = useAskDelete();
  const kinds = registry.isEnabled("gold") ? [...CORE_LISTS, ...GOLD_LISTS] : CORE_LISTS;
  const wanted = listKindOf((useSearch({ strict: false }) as { kind?: unknown }).kind, kinds);
  const [kind, setKind] = useState<ListKind>(wanted ?? "bank");
  const [editing, setEditing] = useState<ListItem | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [seenKind, setSeenKind] = useState<ListKind | null>(wanted);
  if (wanted !== seenKind) {
    setSeenKind(wanted);
    if (wanted) {
      setKind(wanted);
      setEditing(null);
      setName("");
      setNote("");
    }
  }
  const rows = (items.data ?? []).filter((x) => x.kind === kind);
  const clean = name.trim();
  const taken = rows.some((x) => x.id !== editing?.id && x.name.toLowerCase() === clean.toLowerCase());
  const reset = () => {
    setEditing(null);
    setName("");
    setNote("");
  };
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const submit = () => {
    if (!clean || taken) return;
    save.mutate({ id: editing?.id, kind, name: clean, note: note.trim() }, { onSuccess: reset, onError: fail });
  };
  return (
    <Panel title={t("core.settings.section.lists")}>
      <p className="text-small text-muted-foreground">{t("core.lists.hint")}</p>
      <SelectField
        label={t("core.lists.which")}
        value={kind}
        onChange={(v) => {
          setKind(v as ListKind);
          reset();
        }}
        options={kinds.map((k) => ({
          value: k,
          label: t(`core.lists.kind.${k}`),
        }))}
        testId="list-kind"
      />
      <form
        className="flex flex-wrap items-end gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextField
          example={t("core.cua.ex.group")}
          label={t("core.lists.name")}
          value={name}
          onChange={setName}
          error={taken ? t("core.lists.taken") : null}
          testId="list-name"
        />
        <TextField example={t("core.example.note")} label={t("core.lists.note")} value={note} onChange={setNote} />
        <Button type="submit" disabled={!clean || taken || save.isPending}>
          {t(editing ? "core.common.save" : "core.lists.add")}
        </Button>
        {editing ? (
          <Button type="button" variant="outline" onClick={reset}>
            {t("core.common.cancel")}
          </Button>
        ) : null}
      </form>
      <ul className="flex flex-col divide-y" data-testid="list-items">
        {rows.map((x) => (
          <li key={x.id} className="flex min-h-touch items-center justify-between gap-3 py-2">
            <span className="flex flex-col">
              <span dir="auto">{x.name}</span>
              {x.note ? <span className="text-small text-muted-foreground">{x.note}</span> : null}
            </span>
            <span className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-label={t("core.lists.edit", { name: x.name })}
                onClick={() => {
                  setEditing(x);
                  setName(x.name);
                  setNote(x.note);
                }}
              >
                <Pencil aria-hidden />
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={t("core.lists.remove", { name: x.name })}
                disabled={remove.isPending}
                onClick={() => ask(x.name, () => remove.mutate({ id: x.id }, { onSuccess: reset, onError: fail }))}
              >
                <Trash2 aria-hidden />
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {!items.isPending && rows.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("core.lists.empty")}</p>
      ) : null}
      {askDialog}
    </Panel>
  );
}

/** The company's edition profile: chosen once at first setup and fixed after it, so records never mix. Read-only here. */
function ModulesSection() {
  const t = useT();
  const dt = useDynamicT();
  const registry = useModules();
  const current = registry.profile;
  return (
    <Panel title={t("core.settings.edition.title")}>
      <p className="text-small text-muted-foreground">{t("core.settings.edition.hint")}</p>
      <div className="grid gap-2" data-testid="edition-list">
        {current ? (
          <div
            data-testid="edition-current"
            data-profile={current.id}
            className="flex min-h-touch flex-col items-start gap-0.5 rounded-lg border border-brand bg-accent p-3 text-start"
          >
            <span className="flex items-center gap-2 font-medium">
              {dt(current.labelKey)}
              <StatusChip tone="posted">{t("core.settings.edition.current")}</StatusChip>
            </span>
            {current.descriptionKey ? (
              <span className="text-small text-muted-foreground">{dt(current.descriptionKey)}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

interface Field {
  text: string;
  anchor?: string;
}

interface Entry {
  id: string;
  label: string;
  icon: IconComponent;
  group: string;
  advanced: boolean;
  /** Field labels the search also matches; a hit with an anchor highlights that control. */
  fields: Field[];
}

const HIGHLIGHT = ["ring-2", "ring-primary", "rounded-lg", "transition-shadow", "motion-reduce:transition-none"];

/** Settings: grouped list on the start side, one search box over all settings, one section at a time. */
/** The settings that belong to the person, not to the shop. */
const OWN_SECTIONS = ["account", "appearance", "lookprefs"];

/** `pages` replaces the form of a section, e.g. with the simple shop's own page; the list and search stay. */
export function SettingsScreen({ pages = {} }: { pages?: Record<string, ComponentType> }) {
  const t = useT();
  const dt = useDynamicT();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const { enabled, profile } = useModules();
  const [uiMode] = useUiMode();
  const params = useParams({ strict: false }) as { section?: string };
  const settings = useCoreQuery("core.settings.get", {});
  /* Menu leaves link to ?view=<region>: outline that region once the section has rendered. */
  const { view } = useSearch({ strict: false }) as { view?: string };
  useViewFocus(view, Boolean(settings.data));
  const shop = useShop();
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const modulePages = enabled.flatMap((m) => m.settingsPages ?? []).sort((a, b) => a.order - b.order);
  // a seller or a storekeeper only has their own settings
  const restricted = staffReach(useCoreQuery("core.session.me", {}).data?.roles ?? []) !== null;
  const rawSection = params.section ?? (restricted ? "account" : "company");
  const section =
    resolveSection(rawSection, (id) => CORE_SECTION_IDS.includes(id) || modulePages.some((p) => p.id === id)) ??
    rawSection;
  const coreRows = coreSearchRows(shop);
  const allEntries: Entry[] = [
    {
      id: ESSENTIALS_SECTION,
      label: t("core.settings.section.essentials"),
      icon: CORE_SECTIONS.find((c) => c.id === ESSENTIALS_SECTION)?.icon ?? Puzzle,
      group: t("core.settings.group.essentials"),
      advanced: false,
      fields: [],
    },
    ...SETTINGS_GROUPS.flatMap((g) =>
      // text messages with an SMS panel belong to the shop edition
      g.sections
        .filter((id) => id !== "sms" || shop)
        .map((id) => ({
          id,
          label:
            shop && id === "print"
              ? t("core.papers.title")
              : shop && id === "setupprefs"
                ? t("core.shop.setup_section")
                : t(`core.settings.section.${id as CoreSection}`),
          icon: CORE_SECTIONS.find((c) => c.id === id)?.icon ?? Puzzle,
          group: t(`core.settings.group.${g.id}`),
          advanced: g.id === "advanced",
          fields: [
            ...(SEARCH_KEYS[id as CoreSection] ?? [])
              .filter((k) => !shop || !SHOP_HIDDEN.has(k))
              .map((k) => ({ text: dt(k) })),
            ...coreRows.filter((r) => r.section === id).map((r) => ({ text: dt(r.labelKey), anchor: r.anchor })),
          ],
        })),
    ),
    ...modulePages.map((p) => ({
      id: p.id,
      label: dt(p.titleKey),
      icon: p.icon,
      group: p.advanced ? t("core.settings.group.advanced") : t("core.settings.group.modules"),
      advanced: p.advanced === true,
      fields: (p.searchKeys ?? []).map((k) => ({
        text: dt(k.labelKey),
        anchor: k.anchor,
      })),
    })),
  ];
  // Simple mode leaves the Advanced group out of the list (and the search).
  const entries = allEntries.filter(
    (e) => (uiMode !== "simple" || !e.advanced) && (!restricted || OWN_SECTIONS.includes(e.id)),
  );
  const searching = query.trim() !== "";
  const found = entries.flatMap((e) => {
    if (!searching || matchesText(e.label, query)) return [{ ...e, hit: undefined as Field | undefined }];
    const hit = e.fields.find((f) => matchesText(f.text, query));
    return hit ? [{ ...e, hit }] : [];
  });
  const page = modulePages.find((p) => p.id === section);
  const known = entries.some((e) => e.id === section);
  const activeAdvanced = entries.find((e) => e.id === section)?.advanced === true;

  useEffect(() => {
    // the text-messages section is listed only once the edition is known
    if (!known && settings.data && !(section === "sms" && !profile)) navigate({ to: "/settings", replace: true });
  }, [known, settings.data, section, profile, navigate]);

  useEffect(() => {
    if (rawSection !== section)
      navigate({
        to: "/settings/$section",
        params: { section },
        replace: true,
      });
  }, [rawSection, section, navigate]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchKey(e, "filter") || isTypingTarget(e.target)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Scroll to and briefly highlight the control a search result or essentials row points at.
  useEffect(() => {
    if (!focus || !settings.data) return;
    let el: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      el = document.querySelector(`[data-pref="${CSS.escape(focus)}"]`);
      if (!el) return;
      el.scrollIntoView?.({ block: "center", behavior: "smooth" });
      el.classList.add(...HIGHLIGHT);
      timer = setTimeout(() => el?.classList.remove(...HIGHLIGHT), 2500);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
      el?.classList.remove(...HIGHLIGHT);
    };
  }, [focus, section, settings.data]);

  const open = (id: string, anchor?: string) => {
    setQuery("");
    setFocus(anchor ?? null);
    navigate({ to: "/settings/$section", params: { section: id } });
  };

  const Own = pages[section];
  let body: ReactNode = null;
  if (settings.data) {
    const s = settings.data;
    // Remount each form when the server copy changes so drafts start from saved values.
    const k = (v: unknown) => JSON.stringify(v);
    body = Own ? (
      <Own />
    ) : section === ESSENTIALS_SECTION ? (
      <EssentialsSection settings={s} onEdit={open} />
    ) : section === "company" ? (
      <CompanySection key={k(s.company)} settings={s} />
    ) : section === "country" ? (
      <>
        <CountrySection key={k(s.profile)} settings={s} />
        {shop ? <SalesSection settings={s} /> : null}
      </>
    ) : section === "rates" ? (
      <RatesSection key={k(s.rates)} settings={s} />
    ) : section === "lists" ? (
      <ListsSection />
    ) : section === "numbering" ? (
      <NumberingSection key={k(s.numbering)} settings={s} />
    ) : section === "print" ? (
      shop ? (
        <PapersSection key={k(s.print)} settings={s} />
      ) : (
        <PrintSection key={k(s.print)} settings={s} />
      )
    ) : section === "users" ? (
      <UsersSection settings={s} />
    ) : section === "devices" ? (
      <>
        <PhonesPanel />
        <DevicesSection settings={s} />
      </>
    ) : section === "backup" ? (
      <BackupSection key={`${s.backup.auto}:${s.backup.keep_count}:${s.backup.interval_hours}`} settings={s} />
    ) : section === "attachments" ? (
      <AttachmentsSection key={`${s.attachments.max_mb}:${s.attachments.max_files}`} settings={s} />
    ) : section === "appearance" ? (
      <AppearanceSection />
    ) : section === "preferences" ? (
      <PreferencesSection />
    ) : section === "setupprefs" ? (
      <SetupPrefsSection />
    ) : section === "alertprefs" ? (
      <AlertPrefsSection />
    ) : section === "printprefs" ? (
      <PrintPrefsSection />
    ) : section === "lookprefs" ? (
      <LookPrefsSection />
    ) : section === "inputprefs" ? (
      <InputPrefsSection />
    ) : section === "sheetprefs" ? (
      <SheetPrefsSection />
    ) : section === "scanprefs" ? (
      <ScanPrefsSection />
    ) : section === "ownerprefs" ? (
      <OwnerPrefsSection />
    ) : section === "modules" ? (
      <ModulesSection />
    ) : section === "market" ? (
      <MarketSection />
    ) : section === "sms" ? (
      <SmsSection />
    ) : section === "ai" ? (
      <AiSection />
    ) : page ? (
      <page.component />
    ) : null;
  }

  const renderGroup = (group: string, list: typeof found) => (
    <div key={group} className="flex flex-col gap-0.5 pb-2">
      <span className="px-3 text-caption font-semibold text-muted-foreground">{group}</span>
      <ul className="flex flex-col gap-0.5">
        {list.map((e) => {
          const Icon = e.icon;
          const active = e.id === section;
          return (
            <li key={e.id}>
              <Link
                to="/settings/$section"
                params={{ section: e.id }}
                onClick={() => {
                  setQuery("");
                  setFocus(e.hit?.anchor ?? null);
                }}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-touch items-center gap-2 rounded-lg px-3 text-small transition-colors motion-reduce:transition-none lg:min-h-9",
                  active
                    ? "bg-accent font-medium text-foreground"
                    : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <Icon aria-hidden className="size-4 shrink-0" />
                <span className="flex min-w-0 flex-col">
                  {e.label}
                  {e.hit ? <span className="truncate text-caption">{e.hit.text}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
  const mainGroups = [...new Set(found.filter((e) => !e.advanced).map((e) => e.group))];
  const advancedFound = found.filter((e) => e.advanced);

  return (
    <Screen title={t("core.settings.title")} description={t("core.settings.description")} testId="settings">
      <div className="grid gap-4 lg:grid-cols-[14rem_1fr]">
        <div className="flex flex-col gap-2 lg:sticky lg:top-4 lg:self-start">
          <Input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && searching && found[0]) {
                e.preventDefault();
                open(found[0].id, found[0].hit?.anchor);
              } else if (e.key === "Escape" && query) {
                e.stopPropagation();
                setQuery("");
              }
            }}
            placeholder={t("core.settings.search")}
            aria-label={t("core.settings.search")}
            data-testid="settings-search"
          />
          {searching && found.length === 0 ? (
            <p role="status" className="px-1 text-small text-muted-foreground">
              {t("core.settings.search_none")}
            </p>
          ) : null}
          <nav aria-label={t("core.settings.title")} className={searching ? undefined : "hidden lg:block"}>
            {mainGroups.map((group) =>
              renderGroup(
                group,
                found.filter((e) => !e.advanced && e.group === group),
              ),
            )}
            {advancedFound.length > 0 ? (
              <details open={searching || activeAdvanced} className="group pb-2" data-testid="settings-advanced">
                <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between rounded-lg px-3 text-caption font-semibold text-muted-foreground hover:bg-accent/60 lg:min-h-9">
                  {t("core.settings.group.advanced")}
                  <ChevronDown
                    aria-hidden
                    className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                  />
                </summary>
                <ul className="mt-0.5 flex flex-col gap-0.5">
                  {advancedFound.map((e) => {
                    const Icon = e.icon;
                    const active = e.id === section;
                    return (
                      <li key={e.id}>
                        <Link
                          to="/settings/$section"
                          params={{ section: e.id }}
                          onClick={() => {
                            setQuery("");
                            setFocus(e.hit?.anchor ?? null);
                          }}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex min-h-touch items-center gap-2 rounded-lg px-3 text-small transition-colors motion-reduce:transition-none lg:min-h-9",
                            active
                              ? "bg-accent font-medium text-foreground"
                              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                          )}
                        >
                          <Icon aria-hidden className="size-4 shrink-0" />
                          <span className="flex min-w-0 flex-col">
                            {e.label}
                            {e.hit ? <span className="truncate text-caption">{e.hit.text}</span> : null}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </details>
            ) : null}
          </nav>
          {searching ? null : (
            <div className="lg:hidden">
              <NativeSelect
                aria-label={t("core.settings.title")}
                value={section}
                onChange={(e) => open(e.target.value)}
              >
                {entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4" data-testid={`settings-${section}`}>
          {section === "account" && !Own ? (
            <>
              <ProfileSection />
              <AccountSection />
              <TotpSection />
              {shop ? <ApiKeys /> : null}
            </>
          ) : null}
          {section === "companies" && !Own ? <CompaniesSection /> : null}
          {/* these two load their own data, so they do not wait for the settings */}
          {section === "account" || section === "companies" ? (
            Own ? (
              <Own />
            ) : null
          ) : (
            <QueryState
              pending={settings.isPending}
              error={settings.error ? errorText(settings.error) : null}
              onRetry={() => settings.refetch()}
              rows={6}
            >
              {body}
            </QueryState>
          )}
        </div>
      </div>
    </Screen>
  );
}
