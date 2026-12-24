import type { Settings } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, EXAMPLE_HINTS_PREF, useDevicePref } from "@sarbast/ui-kit";
import { useDynamicT } from "../lib";
import { Panel } from "../ui";
import { ESSENTIALS } from "./settings-registry";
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
  const [baseGold] = useDevicePref<number>(PREF.baseGold, 750);
  const [printLang] = useDevicePref<string>(PREF.printLang, "app");
  const [hints] = useDevicePref<boolean>(EXAMPLE_HINTS_PREF, true);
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
      case "karat":
        return String(baseGold);
      case "print_lang":
        return printLang === "app" ? t("core.prefs.setup.print_lang_app") : t(`shell.lang.${printLang as "fa" | "en" | "ckb"}`);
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
        {ESSENTIALS.map((e) => (
          <li key={e.id} className="flex min-h-touch items-center justify-between gap-3 px-3 py-2 text-small">
            <span className="flex min-w-0 flex-col">
              <span>{dt(e.labelKey)}</span>
              <span className="truncate text-caption text-muted-foreground" dir="auto">
                {value(e.id)}
              </span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid={`essential-${e.id}`}
              onClick={() => onEdit(e.section, e.anchor)}
            >
              {t("core.settings.essentials.edit")}
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
