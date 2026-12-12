import {
  type CalendarSet,
  type DigitSet,
  dirOf,
  type Locale,
  setAppLocale,
  setCalendar,
  setDigitSet,
  useCalendar,
  useDigitSet,
  useLocale,
  useT,
} from "@sarbast/i18n";
import {
  type AfterSave,
  Button,
  setAfterSave,
  setWeightDecimals,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  useAfterSave,
  useWeightDecimals,
  type WeightDecimals,
} from "@sarbast/ui-kit";
import { SlidersHorizontal } from "lucide-react";
import { ChoiceGroup } from "./choice-group";
import { type Density, type Theme, usePrefs } from "./prefs";

/** Display settings: language (live, UXR-R27), theme, density, digit set. */
export function PrefsPanel() {
  const t = useT();
  const locale = useLocale();
  const digits = useDigitSet();
  const calendar = useCalendar();
  const { theme, density, setTheme, setDensity } = usePrefs();
  const afterSave = useAfterSave();
  const weightDecimals = useWeightDecimals();
  const side = dirOf(locale) === "rtl" ? "left" : "right";

  return (
    <Sheet>
      <SheetTrigger
        render={<Button variant="ghost" size="icon" aria-label={t("shell.topbar.prefs")} data-testid="prefs-open" />}
      >
        <SlidersHorizontal aria-hidden />
      </SheetTrigger>
      <SheetContent side={side} closeLabel={t("kit.close")} className="gap-6 p-4" data-testid="prefs-panel">
        <SheetHeader className="p-0">
          <SheetTitle>{t("shell.prefs.title")}</SheetTitle>
        </SheetHeader>
        <ChoiceGroup<Locale>
          label={t("shell.prefs.language")}
          value={locale}
          onChange={setAppLocale}
          testId="prefs-language"
          options={[
            { value: "fa", label: t("shell.lang.fa"), lang: "fa" },
            { value: "en", label: t("shell.lang.en"), lang: "en" },
            { value: "ckb", label: t("shell.lang.ckb"), lang: "ckb" },
            { value: "ar", label: t("shell.lang.ar"), lang: "ar" },
            { value: "tr", label: t("shell.lang.tr"), lang: "tr" },
            { value: "fr", label: t("shell.lang.fr"), lang: "fr" },
          ]}
        />
        <ChoiceGroup<Theme>
          label={t("shell.prefs.theme")}
          value={theme}
          onChange={setTheme}
          testId="prefs-theme"
          options={[
            { value: "light", label: t("shell.prefs.theme_light") },
            { value: "dark", label: t("shell.prefs.theme_dark") },
            { value: "hc", label: t("shell.prefs.theme_hc") },
          ]}
        />
        <ChoiceGroup<Density>
          label={t("shell.prefs.density")}
          value={density}
          onChange={setDensity}
          testId="prefs-density"
          options={[
            { value: "comfortable", label: t("shell.prefs.density_comfortable") },
            { value: "compact", label: t("shell.prefs.density_compact") },
          ]}
        />
        <ChoiceGroup<DigitSet>
          label={t("shell.prefs.digits")}
          value={digits}
          onChange={setDigitSet}
          testId="prefs-digits"
          options={[
            { value: "native", label: t("shell.prefs.digits_native") },
            { value: "latn", label: t("shell.prefs.digits_latin") },
          ]}
        />
        {(
          <ChoiceGroup<CalendarSet>
            label={t("shell.prefs.calendar")}
            value={calendar}
            onChange={setCalendar}
            testId="prefs-calendar"
            options={[
              ...(locale === "fa" ? [{ value: "local" as const, label: t("shell.prefs.calendar_local") }] : []),
              { value: "gregorian", label: t("shell.prefs.calendar_gregorian") },
              { value: "hijri", label: t("shell.prefs.calendar_hijri") },
            ]}
          />
        )}
        <ChoiceGroup<AfterSave>
          label={t("shell.prefs.after_save")}
          value={afterSave}
          onChange={setAfterSave}
          testId="prefs-after-save"
          options={[
            { value: "keep", label: t("shell.prefs.after_save_keep") },
            { value: "clear", label: t("shell.prefs.after_save_clear") },
          ]}
        />
        <ChoiceGroup<"0" | "1" | "2" | "3">
          label={t("shell.prefs.weight_decimals")}
          value={String(weightDecimals) as "0" | "1" | "2" | "3"}
          onChange={(v) => setWeightDecimals(Number(v) as WeightDecimals)}
          testId="prefs-weight-decimals"
          options={(["0", "1", "2", "3"] as const).map((n) => ({ value: n, label: n }))}
        />
      </SheetContent>
    </Sheet>
  );
}
