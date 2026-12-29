import type { Settings } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { useToast } from "@sarbast/ui-kit";
import { useCoreMutation, useErrorText } from "../lib";
import { Panel, SelectField } from "../ui";

/** How an invoice of the shop is taxed; chosen once, saved at once. */
export function SalesSection({ settings }: { settings: Settings }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.settings.save");
  return (
    <Panel title={t("core.shop.tax_setting")} testId="settings-sales">
      <p className="text-small text-muted-foreground">{t("core.shop.tax_setting_hint")}</p>
      <SelectField
        label={t("core.shop.tax_mode")}
        value={settings.sales?.tax_mode ?? "line"}
        onChange={(v) =>
          save.mutate(
            { section: "sales", value: { tax_mode: v === "invoice" ? "invoice" : "line" } },
            {
              onSuccess: () => toast.add({ title: t("core.shop.tax_saved"), type: "success" }),
              onError: (e) => toast.add({ title: errorText(e), type: "error" }),
            },
          )
        }
        options={[
          { value: "line", label: t("core.shop.tax_mode_line") },
          { value: "invoice", label: t("core.shop.tax_mode_invoice") },
        ]}
        testId="sales-tax-mode"
      />
    </Panel>
  );
}
