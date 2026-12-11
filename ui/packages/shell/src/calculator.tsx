import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@sarbast/ui-kit";
import { evalExpression } from "@sotun/kit";
import { Delete } from "lucide-react";
import { useState } from "react";
import { useOverlay } from "./overlays";

const PAD = ["7", "8", "9", "/", "4", "5", "6", "*", "1", "2", "3", "-", "0", ".", "(", ")"] as const;

/** F4: desk calculator for quick sums while entering a document; Enter keeps the result as the next start. */
export function CalculatorSheet() {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const open = useOverlay((s) => s.open === "calculator");
  const close = useOverlay((s) => s.close);
  const [text, setText] = useState("");
  const [history, setHistory] = useState<{ expr: string; value: number }[]>([]);
  const value = evalExpression(text);

  const commit = () => {
    if (value === null) return;
    setHistory((all) => [{ expr: text, value }, ...all].slice(0, 8));
    setText(String(value));
  };

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <SheetContent
        side={dirOf(locale) === "rtl" ? "left" : "right"}
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="w-full gap-4 p-4 md:w-80 md:max-w-80"
        data-testid="calculator"
      >
        <SheetHeader className="p-0">
          <SheetTitle>{t("shell.calc.title")}</SheetTitle>
          <SheetDescription>{t("shell.calc.description")}</SheetDescription>
        </SheetHeader>
        <Input
          autoFocus
          dir="ltr"
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
          aria-label={t("shell.calc.expression")}
          data-testid="calc-input"
        />
        <output className="min-h-8 text-end text-h3 font-semibold tabular-nums" data-testid="calc-result">
          {value === null ? "" : fmt.number(value)}
        </output>
        <div className="grid grid-cols-4 gap-2" dir="ltr">
          {PAD.map((key) => (
            <Button key={key} type="button" variant="outline" onClick={() => setText((s) => s + key)}>
              {key === "*" ? "×" : key === "/" ? "÷" : key}
            </Button>
          ))}
          <Button type="button" variant="outline" onClick={() => setText("")}>
            {t("shell.calc.clear")}
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label={t("shell.calc.backspace")}
            onClick={() => setText((s) => s.slice(0, -1))}
          >
            <Delete aria-hidden />
          </Button>
          <Button type="button" variant="outline" onClick={() => setText((s) => `${s}+`)}>
            +
          </Button>
          <Button type="button" disabled={value === null} onClick={commit} data-testid="calc-equals">
            =
          </Button>
        </div>
        {history.length === 0 ? null : (
          <ul className="flex flex-col gap-1 text-small text-muted-foreground">
            {history.map((h, i) => (
              <li key={`${h.expr}-${i}`} className="flex justify-between gap-2 tabular-nums">
                <span dir="ltr" className="truncate">
                  {h.expr}
                </span>
                <button type="button" className="font-medium text-foreground" onClick={() => setText(String(h.value))}>
                  {fmt.number(h.value)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );
}
