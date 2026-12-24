import { useT } from "@sarbast/i18n";
import type { TemplateMenuLabels } from "@sarbast/ui-kit";
import { useEffect } from "react";

/** Alt+T opens the template menu whose trigger carries `testId` (journal and gold vouchers do the same). */
export function useAltT(testId: string) {
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== "t") return;
      const trigger = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      if (!trigger) return;
      event.preventDefault();
      trigger.click();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [testId]);
}

/** Labels of the template popover, shared by every screen that offers templates. */
export function useTemplateLabels(): TemplateMenuLabels {
  const t = useT();
  return {
    trigger: t("core.template.trigger"),
    save: t("core.template.save"),
    namePlaceholder: t("core.template.name_placeholder"),
    everyDays: t("core.template.every_days"),
    empty: t("core.template.empty"),
    due: t("core.template.due"),
    remove: t("core.template.remove"),
  };
}
