import { capQuery, type AssistantAnswer, useCoreClient } from "@sarbast/client-core";
import { baseUnit, dirOf, isMessageKey, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  cn,
  DirectionalIcon,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@sarbast/ui-kit";
import { useModules } from "@sarbast/sdk";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, SendHorizontal, Sparkles } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useOverlay } from "./overlays";

interface Turn {
  id: number;
  question: string;
  answer: AssistantAnswer | null;
  failed: boolean;
}

const SUGGESTIONS = ["sales_today", "top_debtor", "cash", "low_stock"] as const;

/** Ctrl+J: ask questions about the books in plain language; answers come from the server as codes. */
export function AssistantSheet() {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const navigate = useNavigate();
  const client = useCoreClient();
  const hello = useQuery(capQuery(client, "core.system.hello", {}));
  const open = useOverlay((s) => s.open === "assistant");
  const close = useOverlay((s) => s.close);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const nextId = useRef(0);
  // The shop edition asks in its smart box, which also records what is typed there.
  const shop = useModules().profile?.id === "inventory";
  useEffect(() => {
    if (!shop || !open) return;
    close();
    void navigate({ to: "/smart" });
  }, [shop, open, close, navigate]);
  const unit = hello.data?.sample_amount.unit ?? baseUnit();

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    nextId.current += 1;
    const id = nextId.current;
    setTurns((all) => [...all, { id, question: q, answer: null, failed: false }]);
    setText("");
    setBusy(true);
    const result = await client.call("core.assistant.ask", { question: q });
    setBusy(false);
    setTurns((all) =>
      all.map((turn) =>
        turn.id === id ? { ...turn, answer: result.ok ? result.value : null, failed: !result.ok } : turn,
      ),
    );
  };

  const render = (answer: AssistantAnswer) => {
    // this sheet is outside Sales & Inventory, which asks in its smart box: the four sentences it had
    const key = `core.assistant.classic.${answer.key}`;
    const params: Record<string, string> = {};
    for (const [name, value] of Object.entries(answer.params)) {
      const period = `core.smart.period.${value}`;
      if (["amount", "income", "cost"].includes(name)) params[name] = fmt.money({ unit, minor: value });
      else if (name === "count") params[name] = fmt.number(value);
      else params[name] = name === "period" && isMessageKey(period) ? t(period) : value;
    }
    return isMessageKey(key) ? t(key, params) : t("core.assistant.classic.unknown");
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(text);
  };

  if (shop) return null;
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <SheetContent
        side={dirOf(locale) === "rtl" ? "left" : "right"}
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="w-full gap-0 p-0 md:w-96 md:max-w-96"
      >
        <SheetHeader className="border-b p-4">
          <SheetTitle className="flex items-center gap-2">
            <Sparkles aria-hidden className="size-4 text-brand-text" />
            {t("shell.assistant.title")}
          </SheetTitle>
          <SheetDescription>{t("shell.assistant.description")}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" aria-live="polite">
          {turns.length === 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-small text-muted-foreground">{t("shell.assistant.try")}</p>
              {SUGGESTIONS.map((s) => (
                <Button
                  key={s}
                  variant="outline"
                  className="h-auto justify-start py-2 text-start whitespace-normal"
                  onClick={() => void ask(t(`shell.assistant.suggest.${s}`))}
                >
                  {t(`shell.assistant.suggest.${s}`)}
                </Button>
              ))}
            </div>
          ) : null}
          {turns.map((turn) => (
            <div key={turn.id} className="flex flex-col gap-2">
              <p className="max-w-[85%] self-end rounded-xl rounded-ee-sm bg-primary px-3 py-2 text-small text-primary-foreground">
                {turn.question}
              </p>
              <div
                className={cn(
                  "max-w-[90%] self-start rounded-xl rounded-es-sm border bg-card px-3 py-2 text-small",
                  turn.failed && "border-destructive/40 text-destructive",
                )}
              >
                {turn.answer
                  ? render(turn.answer)
                  : turn.failed
                    ? t("kit.loading_error")
                    : t("shell.assistant.thinking")}
                {turn.answer?.link ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="mt-1 h-auto p-0"
                    onClick={() => {
                      close();
                      void navigate({ to: turn.answer?.link ?? "/" });
                    }}
                  >
                    {t("shell.assistant.open_link")}
                    <DirectionalIcon icon={ArrowRight} mirror className="size-3.5" />
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
        <form onSubmit={submit} className="flex items-center gap-2 border-t p-3">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("shell.assistant.placeholder")}
            aria-label={t("shell.assistant.placeholder")}
            className="h-9 flex-1 rounded-lg border border-input bg-transparent px-3 text-small outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            data-testid="assistant-input"
          />
          <Button type="submit" size="icon" disabled={busy || !text.trim()} aria-label={t("shell.assistant.send")}>
            <SendHorizontal aria-hidden className="rtl:-scale-x-100" />
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
