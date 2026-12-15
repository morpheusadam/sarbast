import { cn, FormField } from "@sarbast/ui-kit";
import { type KeyboardEvent, type ReactNode, useId } from "react";

/**
 * Tahesab function keys inside a dialog: F6 saves, F4 edits or clears, F7 runs, F2 deletes.
 * Wraps the dialog fields without a box of its own; Esc and Ctrl+S already belong to the dialog.
 * The handler stops the key so the global F6 (rates) does not fire.
 */
export function FKeys({
  onF2,
  onF4,
  onF7,
  children,
}: {
  onF2?: () => void;
  onF4?: () => void;
  onF7?: () => void;
  children: ReactNode;
}) {
  const handle = (e: KeyboardEvent<HTMLDivElement>) => {
    const act = e.key === "F6" ? "save" : e.key === "F2" ? onF2 : e.key === "F4" ? onF4 : e.key === "F7" ? onF7 : null;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    if (act === "save") e.currentTarget.closest("form")?.requestSubmit();
    else act();
  };
  return (
    <div className="contents" onKeyDown={handle} role="presentation">
      {children}
    </div>
  );
}

/** A titled group of fields, as in Tahesab's group boxes (a clean card, never its old look). */
export function Section({
  title,
  cols = 2,
  testId,
  children,
}: {
  title: string;
  cols?: 1 | 2 | 3;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="rounded-lg border border-border p-3" data-testid={testId}>
      <legend className="px-1 text-small font-medium text-muted-foreground">{title}</legend>
      <div className={cn("grid gap-3", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-3")}>{children}</div>
    </fieldset>
  );
}

/** A computed, read-only value shown like a field. */
export function ReadOut({ label, value, testId }: { label: string; value: string; testId?: string }) {
  const id = useId();
  return (
    <FormField label={label} htmlFor={id}>
      <output
        id={id}
        dir="ltr"
        className="flex min-h-10 items-center rounded-md border border-border bg-muted/40 px-3 text-body tabular-nums"
        data-testid={testId}
      >
        {value}
      </output>
    </FormField>
  );
}
