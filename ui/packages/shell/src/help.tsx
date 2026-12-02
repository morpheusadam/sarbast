import { dirOf, useLocale, useT } from "@sarbast/i18n";
import { Button, Kbd, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { BookOpen } from "lucide-react";
import { SHORTCUTS, useOverlay } from "./overlays";

const KEYS = [
  { keys: SHORTCUTS.palette, label: "shell.help.key_palette" },
  { keys: SHORTCUTS.assistant, label: "shell.help.key_assistant" },
  { keys: SHORTCUTS.help, label: "shell.help.key_help" },
  { keys: "F2", label: "shell.help.key_counter_search" },
  { keys: "F9", label: "shell.help.key_counter_pay" },
  { keys: "F10", label: "shell.help.key_counter_complete" },
  { keys: "Esc", label: "shell.help.key_close" },
] as const;

/** F1: keyboard shortcuts and a link to the help centre. */
export function HelpSheet() {
  const t = useT();
  const locale = useLocale();
  const open = useOverlay((s) => s.open === "help");
  const close = useOverlay((s) => s.close);
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <SheetContent
        side={dirOf(locale) === "rtl" ? "left" : "right"}
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="w-full gap-4 p-4 md:w-96 md:max-w-96"
      >
        <SheetHeader className="p-0">
          <SheetTitle>{t("shell.help.title")}</SheetTitle>
          <SheetDescription>{t("shell.help.description")}</SheetDescription>
        </SheetHeader>
        <section className="flex flex-col gap-2">
          <h3 className="text-small font-semibold">{t("shell.help.shortcuts")}</h3>
          <ul className="flex flex-col divide-y rounded-lg border">
            {KEYS.map((k) => (
              <li key={k.label} className="flex items-center justify-between gap-3 px-3 py-2 text-small">
                <span>{t(k.label)}</span>
                <Kbd>{k.keys}</Kbd>
              </li>
            ))}
          </ul>
        </section>
        <Button variant="outline" render={<Link to="/help" onClick={close} />}>
          <BookOpen aria-hidden />
          {t("shell.help.open_center")}
        </Button>
      </SheetContent>
    </Sheet>
  );
}
