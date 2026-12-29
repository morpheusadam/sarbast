import { type ComponentProps, type KeyboardEvent, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { cn } from "../../lib/utils";
import { type DateCalendar, type DateDigits, displayToIso, isoToDisplay } from "../../lib/calendar";
import { parseDateTyped } from "../../lib/input-parse";
import { useSheetPrefs } from "../../lib/sheet-prefs";
import { addDaysIso as shiftIso, localToday as todayLocalIso } from "../../lib/local-date";
import { getWorkingDate } from "../../lib/working-date";
import { focusNextField } from "./smart-inputs";

export interface DateInputLabels {
  today: string;
  prevDay: string;
  nextDay: string;
  /** Shown under the field when the typed text is not a real date. */
  invalid?: string;
}

type InputProps = Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "dir">;

/**
 * One date field for the whole app. The value is always ISO `YYYY-MM-DD`;
 * the field shows and accepts the locale's calendar (typed `۱۴۰۵/۱۰/۰۲` or
 * `1405/10/02` for Jalali), with Today and previous/next day shortcuts
 * (also the T and Arrow Up/Down keys).
 */
export function DateInput({
  value,
  onChange,
  calendar,
  digits,
  labels,
  className,
  ...rest
}: InputProps & {
  value: string;
  onChange: (iso: string) => void;
  calendar: DateCalendar;
  digits: DateDigits;
  labels: DateInputLabels;
  /** Replaces the example date; empty for an optional field that must not look filled. */
  example?: string;
}) {
  const shown = value ? isoToDisplay(value, calendar, digits) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const sheet = useSheetPrefs();

  const commit = (text: string): boolean => {
    if (text.trim() === "") {
      setBad(false);
      onChange("");
      return true;
    }
    const r = parseDateTyped(text, { calendar, todayIso: todayLocalIso(), workingIso: getWorkingDate() ?? undefined });
    setBad(!r.ok);
    if (r.ok) onChange(r.iso);
    return r.ok;
  };
  const step = (days: number) => {
    setBad(false);
    setDraft(null);
    onChange(shiftIso(value, days));
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (
      sheet.todayKey &&
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      (e.key === ";" || e.code === "Semicolon")
    ) {
      // spreadsheet habit (Settings): Ctrl+; = today
      e.preventDefault();
      setBad(false);
      setDraft(null);
      onChange(todayLocalIso());
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && draft !== null) {
      setDraft(null);
      setBad(false);
      return;
    }
    if (draft === null && (e.key === "+" || e.key === "-")) {
      e.preventDefault();
      step(e.key === "+" ? 1 : -1);
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      step(e.key === "ArrowUp" ? 1 : -1);
    } else if (e.key === "t" || e.key === "T") {
      e.preventDefault();
      setBad(false);
      setDraft(null);
      onChange(todayLocalIso());
    } else if (e.key === "Enter") {
      // commit a typed draft, then walk to the next field (an invalid draft stays put)
      if (draft !== null) {
        const ok = commit(draft);
        setDraft(null);
        if (!ok) return;
      }
      if (focusNextField(e.currentTarget)) e.preventDefault();
    }
  };
  const typed =
    draft !== null && draft.trim() !== ""
      ? parseDateTyped(draft, { calendar, todayIso: todayLocalIso(), workingIso: getWorkingDate() ?? undefined })
      : null;
  const previewIso = typed?.ok && typed.short && typed.iso !== value ? typed.iso : null;
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <div className="flex items-center gap-1">
        <Input
          // R1 (G-A3/G-A9): an empty date field shows today's date in the active calendar as its example
          example={isoToDisplay(todayLocalIso(), calendar, digits)}
          {...rest}
          type="text"
          dir="ltr"
          className="min-w-[9.5rem] tabular-nums"
          inputMode="numeric"
          autoComplete="off"
          value={draft ?? shown}
          aria-invalid={bad || rest["aria-invalid"] ? true : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            if (displayToIso(e.target.value, calendar) !== null) commit(e.target.value);
          }}
          onBlur={(e) => {
            if (draft !== null) commit(draft);
            setDraft(null);
            rest.onBlur?.(e);
          }}
          onKeyDown={onKey}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={labels.prevDay}
          title={labels.prevDay}
          onClick={() => step(-1)}
          tabIndex={-1}
        >
          −
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          title={labels.today}
          onClick={() => {
            setBad(false);
            setDraft(null);
            onChange(todayLocalIso());
          }}
          tabIndex={-1}
        >
          {labels.today}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={labels.nextDay}
          title={labels.nextDay}
          onClick={() => step(1)}
          tabIndex={-1}
        >
          +
        </Button>
      </div>
      {previewIso ? (
        <span className="text-xs text-muted-foreground" dir="ltr" data-testid="date-preview">
          {isoToDisplay(previewIso, calendar, digits)}
        </span>
      ) : bad && labels.invalid ? (
        <span className="text-xs text-destructive" role="status" data-testid="date-invalid">
          {labels.invalid}
        </span>
      ) : null}
    </div>
  );
}
