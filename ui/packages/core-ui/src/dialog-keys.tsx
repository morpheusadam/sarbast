import type { KeyboardEvent, ReactNode } from "react";

/** Tahesab-style function keys inside one dialog (F6 = save, F2 = delete ...). Esc is handled by the dialog itself. */
export function DialogKeys({
  keys,
  children,
}: {
  keys: Partial<Record<"F2" | "F3" | "F4" | "F5" | "F6", () => void>>;
  children: ReactNode;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const run = (keys as Record<string, (() => void) | undefined>)[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only listens for bubbled function keys
    <div className="contents" onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

/** A captioned group of fields, like a Tahesab group box. */
export function FormGroup({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-md border p-3" data-testid={testId}>
      <legend className="px-1 text-small font-medium text-muted-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}
