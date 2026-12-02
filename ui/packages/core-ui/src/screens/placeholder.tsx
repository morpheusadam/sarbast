import { type MessageKey, useT } from "@sarbast/i18n";
import { EmptyState } from "@sarbast/ui-kit";
import { Construction } from "lucide-react";

/** Empty M0 route: title plus "planned for a later milestone". */
export function placeholderScreen(titleKey: MessageKey) {
  function PlaceholderScreen() {
    const t = useT();
    return (
      <section className="p-4 md:p-6">
        <h1 className="sr-only">{t(titleKey)}</h1>
        <EmptyState icon={Construction} title={t(titleKey)}>
          {t("kit.placeholder.body")}
        </EmptyState>
      </section>
    );
  }
  PlaceholderScreen.displayName = `Placeholder(${titleKey})`;
  return PlaceholderScreen;
}
