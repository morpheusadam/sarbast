import { dirOf, useLocale, useT } from "@sarbast/i18n";
import { bindingFromEvent } from "@sotun/kit";
import {
  Button,
  CUSTOM_KEYS,
  type CustomKeyId,
  Input,
  keyLabel,
  keysSnapshot,
  keyTakenBy,
  setKeyBinding,
  subscribeKeys,
  Kbd,
  matchesText,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@sarbast/ui-kit";
import { Link, useMatches } from "@tanstack/react-router";
import { BookOpen } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AboutButton } from "./about";
import { TipOfTheDay } from "./tips";
import { SHORTCUTS, useOverlay } from "./overlays";

const KEY_DEFAULTS: Record<CustomKeyId, string> = {
  palette: SHORTCUTS.palette,
  assistant: SHORTCUTS.assistant,
  calculator: SHORTCUTS.calculator,
  newRecord: SHORTCUTS.newRecord,
};
type Row = { id?: CustomKeyId; keys: string; label: Parameters<ReturnType<typeof useT>>[0] };
const KEYS: readonly Row[] = [
  { id: "palette", keys: SHORTCUTS.palette, label: "shell.help.key_palette" },
  { id: "assistant", keys: SHORTCUTS.assistant, label: "shell.help.key_assistant" },
  { id: "calculator", keys: SHORTCUTS.calculator, label: "shell.help.key_calculator" },
  { keys: SHORTCUTS.referencePane, label: "shell.help.key_reference" },
  { keys: `${SHORTCUTS.help} / ${SHORTCUTS.shortcuts}`, label: "shell.help.key_help" },
  { id: "newRecord", keys: SHORTCUTS.newRecord, label: "shell.help.key_new" },
  { keys: SHORTCUTS.filter, label: "shell.help.key_filter" },
  { keys: "Alt 1-8", label: "shell.help.key_tabs" },
  { keys: "1-4", label: "shell.help.key_home_tiles" },
  { keys: SHORTCUTS.close, label: "shell.help.key_close" },
];

/** Shown only on the counter, which owns these F-keys. */
const COUNTER_KEYS: readonly Row[] = [
  { keys: SHORTCUTS.find, label: "shell.help.key_counter_search" },
  { keys: SHORTCUTS.settle, label: "shell.help.key_counter_pay" },
  { keys: SHORTCUTS.complete, label: "shell.help.key_counter_complete" },
];

/** Shown only on a new sale or purchase. */
const INVOICE_KEYS: readonly Row[] = [
  { keys: SHORTCUTS.find, label: "shell.help.key_invoice_item" },
  { keys: SHORTCUTS.party, label: "shell.help.key_invoice_party" },
  { keys: SHORTCUTS.newLine, label: "shell.help.key_invoice_add" },
  { keys: SHORTCUTS.copyLine, label: "shell.help.key_invoice_copy" },
  { keys: SHORTCUTS.removeLine, label: "shell.help.key_invoice_remove" },
  { keys: "T / + / -", label: "shell.help.key_invoice_date" },
  { keys: SHORTCUTS.save, label: "shell.help.key_invoice_save" },
  { keys: SHORTCUTS.post, label: "shell.help.key_invoice_post" },
  { keys: SHORTCUTS.settle, label: "shell.help.key_invoice_settle" },
  { keys: SHORTCUTS.print, label: "shell.help.key_invoice_print" },
];

/** F1: keyboard shortcuts and a link to the help centre. */
export function HelpSheet() {
  const t = useT();
  const locale = useLocale();
  const open = useOverlay((s) => s.open === "help");
  const close = useOverlay((s) => s.close);
  const matches = useMatches();
  const counter = matches[matches.length - 1]?.staticData.layout === "counter";
  const path = matches[matches.length - 1]?.pathname;
  const invoice = path === "/sales/new" || path === "/purchases/new";
  const [query, setQuery] = useState("");
  useSyncExternalStore(subscribeKeys, keysSnapshot);
  const [capturing, setCapturing] = useState<CustomKeyId | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") return setCapturing(null);
      const binding = bindingFromEvent(e);
      if (!binding) return;
      if (keyTakenBy(capturing, binding)) return setTaken(binding.label);
      setKeyBinding(capturing, binding);
      setTaken(null);
      setCapturing(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [capturing]);
  const screenKeys = counter ? COUNTER_KEYS : invoice ? INVOICE_KEYS : [];
  const rows: Row[] = [...screenKeys, ...KEYS]
    .map((k) => (k.id && CUSTOM_KEYS.includes(k.id) ? { ...k, keys: keyLabel(k.id) } : k))
    .filter((k) => matchesText(`${t(k.label)} ${k.keys}`, query));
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
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t("shell.help.search")}
            placeholder={t("shell.help.search")}
          />
          <ul className="flex flex-col divide-y rounded-lg border">
            {rows.map((k) => (
              <li key={k.label} className="flex items-center justify-between gap-3 px-3 py-2 text-small">
                <span>{t(k.label)}</span>
                <span className="flex items-center gap-2">
                  {k.id && capturing === k.id ? (
                    <span className="text-muted-foreground">{t("shell.help.key_press")}</span>
                  ) : (
                    <Kbd>{k.keys}</Kbd>
                  )}
                  {k.id ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setTaken(null);
                        setCapturing(capturing === k.id ? null : (k.id ?? null));
                      }}
                    >
                      {t("shell.help.key_change")}
                    </Button>
                  ) : null}
                  {k.id && k.keys !== KEY_DEFAULTS[k.id] ? (
                    <Button variant="ghost" size="sm" onClick={() => setKeyBinding(k.id as CustomKeyId, null)}>
                      {t("shell.help.key_reset")}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          {taken ? <p className="text-small text-destructive">{t("shell.help.key_taken", { key: taken })}</p> : null}
        </section>
        <Button variant="outline" render={<Link to="/help" onClick={close} />}>
          <BookOpen aria-hidden />
          {t("shell.help.open_center")}
        </Button>
        <TipOfTheDay />
        <AboutButton />
      </SheetContent>
    </Sheet>
  );
}
