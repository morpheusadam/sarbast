import type { Settings } from "@sarbast/client-core";
import { useCalendar, useDigitSet, useLocale, useT } from "@sarbast/i18n";
import { Button, DateInput, EXAMPLE_HINTS_PREF, setWorkingDate, useDevicePref, useWorkingDate } from "@sarbast/ui-kit";
import { todayIso, useDynamicT } from "../lib";
import { Panel } from "../ui";
import { useShop } from "../shop";
import { ESSENTIALS, SHOP_HIDDEN } from "./settings-registry";
import { PREF } from "./settings-prefs";

/**
 * The essentials view: the dozen settings most people ever change, each as a row with its current value and a button
 * that opens the full control and highlights it. No control is duplicated here, so nothing can drift out of sync.
 */
export function EssentialsSection({
  settings,
  onEdit,
}: {
  settings: Settings;
  onEdit: (section: string, anchor?: string) => void;
}) {
  const t = useT();
  const dt = useDynamicT();
  const shop = useShop();
  const [baseGold] = useDevicePref<number>(PREF.baseGold, 750);
  const [printLang] = useDevicePref<string>(PREF.printLang, "app");
  const [hints] = useDevicePref<boolean>(EXAMPLE_HINTS_PREF, true);
  const locale = useLocale();
  const calendarSet = useCalendar();
  const digitSet = useDigitSet();
  const working = useWorkingDate();
  const calendar = (locale === "fa" || locale === "ckb") && calendarSet === "local" ? "jalali" : "gregorian";
  const digits =
    digitSet === "latn"
      ? "latn"
      : locale === "fa"
        ? "persian"
        : locale === "ckb" || locale === "ar"
          ? "arabic"
          : "latn";
  const unset = t("core.settings.essentials.unset");
  const value = (id: string): string => {
    switch (id) {
      case "company_name":
        return settings.company.name.trim() || unset;
      case "currency":
        return settings.profile.currency || unset;
      case "calendar":
        return t(`core.settings.country.calendar_${settings.profile.calendar}`);
      case "tax_rate":
        return `${settings.profile.tax_rate_pct}%`;
      case "fiscal_year":
        return settings.company.fiscal_year_start || "01-01";
      case "cash_box":
        return settings.company.default_cash_box?.trim() || unset;
      case "doc_currency":
        return settings.company.default_doc_currency || t("core.settings.company.doc_currency_base");
      case "karat":
        return String(baseGold);
      case "print_lang":
        return printLang === "app"
          ? t("core.prefs.setup.print_lang_app")
          : t(`shell.lang.${printLang as "fa" | "en" | "ckb"}`);
      case "hints":
        return hints ? t("core.settings.essentials.on") : t("core.settings.essentials.off");
      default:
        return "";
    }
  };
  return (
    <Panel title={t("core.settings.section.essentials")}>
      <p className="text-small text-muted-foreground">{t("core.settings.essentials.hint")}</p>
      <ul className="flex flex-col divide-y rounded-lg border" data-testid="settings-essentials">
        {ESSENTIALS.filter((e) => !shop || !SHOP_HIDDEN.has(e.anchor ?? "")).map((e) => (
          <li key={e.id} className="flex min-h-touch items-center justify-between gap-3 px-3 py-2 text-small">
            <span className="flex min-w-0 flex-col">
              <span>{dt(e.labelKey)}</span>
              {e.id === "working_date" ? null : (
                <span className="truncate text-caption text-muted-foreground" dir="auto">
                  {value(e.id)}
                </span>
              )}
            </span>
            {e.id === "working_date" ? (
              // The working date is session state, not a stored setting: it is edited right here, the same value the status bar shows.
              <span className="flex items-center gap-2">
                <DateInput
                  data-testid="essential-working-date"
                  aria-label={t("shell.working_date.title")}
                  value={working ?? todayIso()}
                  onChange={(iso) => setWorkingDate(iso === "" ? null : iso)}
                  calendar={calendar}
                  digits={digits}
                  labels={{
                    today: t("core.date.today"),
                    prevDay: t("core.date.prev_day"),
                    nextDay: t("core.date.next_day"),
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={working === null}
                  onClick={() => setWorkingDate(null)}
                >
                  {t("shell.working_date.reset")}
                </Button>
              </span>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid={`essential-${e.id}`}
                onClick={() => onEdit(e.section, e.anchor)}
              >
                {t("core.settings.essentials.edit")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
