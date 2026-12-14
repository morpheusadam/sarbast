import type { IconComponent } from "@sarbast/sdk";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Skeleton } from "../ui/skeleton";
import { useKitLabels } from "./labels";

/** Page title row: title, optional description, actions at the end side. */
export function PageHeader({
  title,
  description,
  actions,
  leading,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="flex min-w-0 items-start gap-2">
        {leading}
        <div className="min-w-0">
          <h1 className="text-h2 leading-tight font-bold tracking-tight">{title}</h1>
          {description ? <p className="mt-1 text-small text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export type Tone =
  | "neutral"
  | "debit"
  | "credit"
  | "profit"
  | "loss"
  | "warning"
  | "info"
  | "posted"
  | "draft"
  | "brand";

const toneText: Record<Tone, string> = {
  neutral: "",
  debit: "text-debit",
  credit: "text-credit",
  profit: "text-profit",
  loss: "text-loss",
  warning: "text-warning",
  info: "text-info",
  posted: "text-posted",
  draft: "text-draft",
  brand: "text-brand-text",
};

/**
 * A preformatted number. Wrapped in an LTR isolate so the sign and separators
 * never reorder inside RTL text (UXR-R04).
 */
export function Amount({
  value,
  tone = "neutral",
  className,
  unit,
}: {
  value: string;
  tone?: Tone;
  className?: string;
  unit?: string;
}) {
  return (
    <span className={cn("tabular-nums whitespace-nowrap", toneText[tone], className)}>
      <bdi dir="ltr">{value}</bdi>
      {unit ? (
        <>
          {"\u00A0"}
          <span className="text-[0.85em] font-normal text-muted-foreground">{unit}</span>
        </>
      ) : null}
    </span>
  );
}

const chipTone: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  debit: "bg-debit/12 text-debit",
  credit: "bg-credit/12 text-credit",
  profit: "bg-profit/12 text-profit",
  loss: "bg-loss/12 text-loss",
  warning: "bg-warning/15 text-warning",
  info: "bg-info/12 text-info",
  posted: "bg-posted/12 text-posted",
  draft: "bg-draft/15 text-draft",
  brand: "bg-brand text-brand-foreground",
};

/** Status pill: colour is never the only signal, the label always shows. */
export function StatusChip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium whitespace-nowrap",
        chipTone[tone],
        className,
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

/** KPI tile for dashboards. */
export function StatCard({
  label,
  value,
  icon: Icon,
  delta,
  hint,
  testId,
}: {
  label: string;
  value: ReactNode;
  icon?: IconComponent;
  delta?: { text: string; tone: Tone };
  hint?: ReactNode;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className="flex flex-col gap-2 rounded-xl border bg-card p-4 text-card-foreground">
      <div className="flex items-center justify-between gap-2">
        <span className="text-small text-muted-foreground">{label}</span>
        {Icon ? (
          <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Icon aria-hidden className="size-4" />
          </span>
        ) : null}
      </div>
      <div className="text-h2 leading-none font-bold tracking-tight">{value}</div>
      {delta || hint ? (
        <div className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
          {delta ? <span className={cn("font-medium", toneText[delta.tone])}>{delta.text}</span> : null}
          {hint}
        </div>
      ) : null}
    </div>
  );
}

/** Label + control + hint/error, wired for screen readers. */
export function FormField({
  label,
  htmlFor,
  error,
  hint,
  required,
  inline,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string;
  required?: boolean;
  /** Label beside the control on wide screens (dense entry forms). */
  inline?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5",
        inline && "md:grid md:grid-cols-[8rem_1fr] md:items-center md:gap-x-3 md:gap-y-1 md:[&>p]:col-start-2",
        className,
      )}
    >
      <label htmlFor={htmlFor} className="text-small font-medium">
        {label}
        {required ? <span aria-hidden className="ms-0.5 text-destructive after:content-['*']" /> : null}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-caption text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="text-caption text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Loading skeleton / error with retry / content, for any query. */
export function QueryState({
  pending,
  error,
  onRetry,
  rows = 4,
  children,
}: {
  pending: boolean;
  error: string | null;
  onRetry?: () => void;
  rows?: number;
  children: ReactNode;
}) {
  const labels = useKitLabels();
  if (error)
    return (
      <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-8 text-center">
        <p className="font-medium">{labels.loadingError}</p>
        <p className="text-caption text-muted-foreground">{error}</p>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg border px-3 py-1.5 text-small font-medium hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {labels.retry}
          </button>
        ) : null}
      </div>
    );
  if (pending)
    return (
      <div aria-busy="true" className="flex flex-col gap-2">
        {Array.from({ length: rows }, (_, n) => (
          <Skeleton key={n} className="h-9 w-full" />
        ))}
      </div>
    );
  return <>{children}</>;
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border bg-muted px-1 font-sans text-[11px] font-medium text-muted-foreground pointer-coarse:hidden",
        "in-data-[slot=button]:border-current/30 in-data-[slot=button]:bg-transparent in-data-[slot=button]:text-current",
        className,
      )}
    >
      <bdi dir="ltr">{children}</bdi>
    </kbd>
  );
}

/** Horizontal wizard progress. */
export function Stepper({ steps, current }: { steps: readonly string[]; current: number }) {
  const labels = useKitLabels();
  return (
    <ol className="flex w-full items-center gap-2">
      {steps.map((step, n) => (
        <li key={step} className="flex flex-1 items-center gap-2" aria-current={n === current ? "step" : undefined}>
          <span
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-full border text-caption font-semibold",
              n < current && "border-primary bg-primary text-primary-foreground",
              n === current && "border-primary text-primary",
              n > current && "text-muted-foreground",
            )}
          >
            {labels.digits(n + 1)}
          </span>
          <span
            className={cn("hidden text-small lg:inline", n === current ? "font-semibold" : "text-muted-foreground")}
          >
            {step}
          </span>
          {n < steps.length - 1 ? <span aria-hidden className="h-px flex-1 bg-border" /> : null}
        </li>
      ))}
    </ol>
  );
}

/** Numeric keypad for the PIN lock screen. */
export function PinPad({
  onDigit,
  onBackspace,
  backspaceLabel,
  disabled,
}: {
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  backspaceLabel: string;
  disabled?: boolean;
}) {
  const labels = useKitLabels();
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
  const key =
    "flex h-14 items-center justify-center rounded-xl border bg-card text-h2 font-semibold transition-colors hover:bg-muted active:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50";
  return (
    <div dir="ltr" className="grid grid-cols-3 gap-3">
      {keys.map((d) => (
        <button key={d} type="button" className={key} disabled={disabled} onClick={() => onDigit(d)}>
          {labels.digits(d)}
        </button>
      ))}
      <span />
      <button type="button" className={key} disabled={disabled} onClick={() => onDigit("0")}>
        {labels.digits("0")}
      </button>
      <button
        type="button"
        className={cn(key, "text-body")}
        disabled={disabled}
        onClick={onBackspace}
        aria-label={backspaceLabel}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Z" />
          <path d="m18 9-6 6M12 9l6 6" />
        </svg>
      </button>
    </div>
  );
}
