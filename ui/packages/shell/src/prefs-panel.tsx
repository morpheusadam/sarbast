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
import { type Density, type TextSize, type Theme, usePrefs } from "./prefs";

/** Display settings: language (live, UXR-R27), theme, density, digit set. */
export function PrefsPanel() {
  const t = useT();
  const locale = useLocale();
  const digits = useDigitSet();
  const calendar = useCalendar();
  const {
    textSize,
    setTextSize,
    theme,
    density,
    setTheme,
    setDensity,
    backgroundImage,
    setBackgroundImage,
    classicLayout,
    setClassicLayout,
  } = usePrefs();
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
        <ChoiceGroup<TextSize>
          label={t("shell.prefs.text_size")}
          value={textSize}
          onChange={setTextSize}
          testId="prefs-text-size"
          options={[
            { value: "normal", label: t("shell.prefs.text_size_normal") },
            { value: "large", label: t("shell.prefs.text_size_large") },
            { value: "xlarge", label: t("shell.prefs.text_size_xlarge") },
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
        {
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
        }
        <ChoiceGroup<"current" | "classic">
          label={t("shell.prefs.layout")}
          value={classicLayout ? "classic" : "current"}
          onChange={(v) => setClassicLayout(v === "classic")}
          testId="prefs-layout"
          options={[
            { value: "current", label: t("shell.prefs.layout_current") },
            { value: "classic", label: t("shell.prefs.layout_classic") },
          ]}
        />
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
        <div className="grid gap-2" data-testid="prefs-background">
          <span className="text-sm font-medium">{t("shell.prefs.background")}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label={t("shell.prefs.background")}
            data-testid="prefs-background-file"
            className="text-sm"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file || file.size > 600_000) return;
              const reader = new FileReader();
              reader.onload = () => typeof reader.result === "string" && setBackgroundImage(reader.result);
              reader.readAsDataURL(file);
            }}
          />
          {backgroundImage ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setBackgroundImage("")}
              data-testid="prefs-background-clear"
            >
              {t("shell.prefs.background_clear")}
            </Button>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
