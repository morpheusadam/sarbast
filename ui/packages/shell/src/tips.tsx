import { useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { Lightbulb } from "lucide-react";
import { useState } from "react";
import { SHORTCUTS } from "./overlays";
const TIPS = ["palette", "assistant", "calculator", "help", "drafts", "filter", "statement", "backup"] as const;
const DAY_MS = 86_400_000;
/** Tip of the day (Tahesab "Sokhan"): rotates by calendar day; the button shows the next one. */
export function TipOfTheDay() {
  const t = useT();
  const [day, setDay] = useState(() => Math.floor(Date.now() / DAY_MS));
  const index = day % TIPS.length;
  const tip = TIPS[index] as (typeof TIPS)[number];
  const keys = {
    palette: SHORTCUTS.palette,
    assistant: SHORTCUTS.assistant,
    calculator: SHORTCUTS.calculator,
    help: SHORTCUTS.help,
    filter: SHORTCUTS.filter,
  };
  return (
    <section className="flex flex-col gap-1 rounded-lg border bg-muted p-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1 text-small font-semibold">
          <Lightbulb aria-hidden className="size-4" />
          {t("shell.tips.title")}
        </h3>
        <Button variant="ghost" size="sm" onClick={() => setDay((d) => d + 1)}>
          {t("shell.tips.next")}
        </Button>
      </div>
      <p className="text-small">{t(`shell.tips.${tip}`, { key: keys[tip as keyof typeof keys] ?? "" })}</p>
    </section>
  );
}
