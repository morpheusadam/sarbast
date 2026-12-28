import { dirOf, useCalendar, useDigitSet, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  cn,
  DateInput,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  focusFirstInvalid,
  foldNumberText,
  hintPlaceholder,
  useExampleHints,
  useFocusReturn,
  FormField,
  formFields,
  Input,
  Lookup,
  matchKey,
  NativeSelect,
  NumberInput,
  ownsTarget,
  PageHeader,
  type SheetKind,
  SuggestInput,
} from "@sarbast/ui-kit";
import { toUserDecimal } from "@sarbast/client-core";
import {
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  useId,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { ayarToPurity, useGoldQuery } from "./lib";
import { ScaleTake } from "./scale";
// Layout helpers mirrored from core-ui: module packages may not import each other (boundaries.json).

/** Standard page frame: title row + content, dense on desktop, gutters on phones. */
export function Screen({
  title,
  description,
  actions,
  leading,
  children,
  wide = true,
  testId,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cn("mx-auto flex w-full flex-col gap-4 p-4 md:p-6", wide ? "max-w-[96rem]" : "max-w-3xl")}
    >
      <PageHeader title={title} description={description} actions={actions} leading={leading} />
      {children}
    </div>
  );
}

/** Content card with an optional heading row. */
export function Panel({
  title,
  actions,
  children,
  className,
  testId,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section
      data-testid={testId}
      className={cn("flex flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground", className)}
    >
      {title || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title ? <h2 className="text-body font-semibold">{title}</h2> : <span />}
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Dialog wrapping a form; the portal gets an explicit direction (UXR-R10). */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  pending,
  onSubmit,
  children,
  wide,
  testId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submitLabel: string;
  pending?: boolean;
  onSubmit: () => void;
  children: ReactNode;
  wide?: boolean;
  testId?: string;
}) {
  const t = useT();
  const locale = useLocale();
  useFocusReturn(open);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // a dialog opened from inside another form must not submit that form too
    e.stopPropagation();
    const form = e.currentTarget;
    onSubmit();
    // a refused save leaves the first bad field marked: put the cursor there
    requestAnimationFrame(() => focusFirstInvalid(form));
  };
  // G-C5: the first field takes focus when the dialog opens, unless a field (autoFocus) already has it.
  const focusFirst = (form: HTMLFormElement | null) => {
    if (!form) return;
    requestAnimationFrame(() => {
      if (
        form.contains(document.activeElement) &&
        /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "")
      )
        return;
      formFields(form)
        .find((el) => !el.hasAttribute("readonly") && !(el instanceof HTMLInputElement && el.type === "checkbox"))
        ?.focus();
    });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className={cn("max-h-[90dvh] overflow-y-auto", wide ? "md:max-w-2xl" : "md:max-w-lg")}
        data-testid={testId}
      >
        <form ref={focusFirst} onKeyDown={walkForm} onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("gold.common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Text field bound to a string value with label, error and hint. */
/** Calendar, digits and labels for the shared DateInput (Jalali for fa/ckb, else Gregorian). */
export function DateBox(props: Omit<ComponentProps<typeof DateInput>, "calendar" | "digits" | "labels">) {
  const t = useT();
  const locale = useLocale();
  const calendarSet = useCalendar();
  const digitSet = useDigitSet();
  const calendar = (locale === "fa" || locale === "ckb") && calendarSet === "local" ? "jalali" : "gregorian";
  const digits =
    digitSet === "latn"
      ? "latn"
      : locale === "fa"
        ? "persian"
        : locale === "ckb" || locale === "ar"
          ? "arabic"
          : "latn";
  const labels = {
    today: t("core.date.today"),
    prevDay: t("core.date.prev_day"),
    nextDay: t("core.date.next_day"),
    invalid: t("core.date.invalid"),
  };
  return <DateInput {...props} calendar={calendar} digits={digits} labels={labels} />;
}

export function TextField({
  label,
  value,
  onChange,
  error,
  hint,
  required,
  type = "text",
  dir,
  inputMode,
  signed,
  entry,
  history,
  className,
  testId,
  autoFocus,
  weigh,
  onScale,
  suggestions,
  example,
  readOnly,
  extra,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
  required?: boolean;
  type?: "text" | "date" | "tel" | "password" | "search";
  dir?: "ltr" | "rtl" | "auto";
  inputMode?: "decimal" | "numeric" | "tel" | "text";
  /** Decimal fields that may be negative: brackets such as (500) mean -500. */
  signed?: boolean;
  /** Spreadsheet-style input (Settings): "money" fields take `*`, k/m/b, 1e3 and formulas; "number" fields formulas. */
  entry?: SheetKind;
  /** Key for this device's recent values; false keeps none. Defaults to the label. */
  history?: string | false;
  className?: string;
  testId?: string;
  autoFocus?: boolean;
  /** A weight in grams: offers to take it from the connected scale. */
  weigh?: boolean;
  /** Called with the grams when the weight is taken from the scale (instead of typed). */
  onScale?: (grams: string) => void;
  /** Earlier texts offered while typing. */
  suggestions?: readonly string[];
  /** R1: example text shown as the placeholder while example hints are on. */
  example?: string;
  /** The value is shown but cannot be typed over (for example a ticked market rate). */
  readOnly?: boolean;
  /** Small control shown under the input, such as the market-rate tick. */
  extra?: ReactNode;
}) {
  const id = useId();
  const decimalMark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const numeric = type === "text" && inputMode === "decimal";
  const textual = type === "text" && (inputMode === undefined || inputMode === "text");
  const scaleOnly = useGoldQuery("gold.settings.get", {}).data?.scale_only_weight === true && !!weigh;
  return (
    <FormField label={label} htmlFor={id} error={error} hint={hint} required={required} className={className}>
      {type === "date" ? (
        <DateBox
          id={id}
          value={value}
          required={required}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          data-testid={testId}
          onChange={onChange}
        />
      ) : numeric ? (
        <NumberInput
          id={id}
          required={required}
          autoFocus={autoFocus}
          readOnly={scaleOnly || readOnly}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          data-testid={testId}
          dir={dir ?? "ltr"}
          example={example}
          inputMode="decimal"
          value={value}
          signed={signed}
          spreadsheet={entry}
          settle={entry === "ayar" ? ayarToPurity : undefined}
          decimalMark={decimalMark}
          onValueChange={onChange}
        />
      ) : textual ? (
        <SuggestInput
          id={id}
          required={required}
          autoFocus={autoFocus}
          readOnly={scaleOnly || readOnly}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          data-testid={testId}
          dir={dir ?? "auto"}
          example={example}
          value={value}
          suggestions={suggestions}
          history={history === false ? undefined : (history ?? label)}
          onValueChange={onChange}
        />
      ) : (
        <Input
          id={id}
          type={type}
          readOnly={scaleOnly || readOnly}
          dir={dir ?? (type === "tel" ? "ltr" : "auto")}
          example={example}
          inputMode={inputMode}
          value={value}
          required={required}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          data-testid={testId}
          list={suggestions?.length ? `${id}-list` : undefined}
          onChange={(e) =>
            onChange(
              type === "tel" || inputMode === "tel"
                ? foldPhone(e.target.value)
                : inputMode === "numeric"
                  ? foldNumberText(e.target.value)
                  : e.target.value,
            )
          }
        />
      )}
      {suggestions?.length ? (
        <datalist id={`${id}-list`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
      {weigh ? <ScaleTake onTake={onScale ?? onChange} /> : null}
      {extra}
    </FormField>
  );
}

/** Native select with label; options are already translated. */
export function SelectField({
  label,
  value,
  onChange,
  options,
  error,
  required,
  placeholder,
  className,
  testId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  error?: string | null;
  required?: boolean;
  placeholder?: string;
  className?: string;
  testId?: string;
}) {
  const id = useId();
  return (
    <FormField label={label} htmlFor={id} error={error} required={required} className={className}>
      <NativeSelect
        id={id}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    </FormField>
  );
}

/**
 * Searchable picker (type-ahead combobox) with label and error; options are already translated.
 * `none` adds an empty first row so an optional pick can be cleared.
 */
/** A phone number typed in Persian or Arabic-Indic digits is kept in ASCII digits (G-C112). */
export function foldPhone(text: string): string {
  return text.replace(/[\u06f0-\u06f9\u0660-\u0669]/g, (c) => {
    const cp = c.codePointAt(0) ?? 0;
    return String(cp >= 0x06f0 ? cp - 0x06f0 : cp - 0x0660);
  });
}

export function LookupField({
  label,
  value,
  onChange,
  options,
  error,
  required,
  example,
  none,
  autoFocus,
  className,
  testId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string }[];
  error?: string | null;
  required?: boolean;
  /** R1 example shown in the empty box while example hints are on. */
  example?: string;
  none?: boolean;
  autoFocus?: boolean;
  className?: string;
  testId?: string;
}) {
  const id = useId();
  const t = useT();
  const [hintsOn] = useExampleHints();
  const rows = [
    ...(none ? [{ id: "", label: "", search: "", cells: ["—"] as const }] : []),
    ...options.map((o) => ({ id: o.value, label: o.label, cells: [o.label] as const })),
  ];
  return (
    <FormField label={label} htmlFor={id} error={error} required={required} className={className}>
      <Lookup
        id={id}
        label={label}
        options={rows}
        columns={[{ label }]}
        value={value}
        onSelect={onChange}
        placeholder={hintPlaceholder(hintsOn, example, undefined)}
        empty={t("gold.common.no_match")}
        invalid={Boolean(error)}
        autoFocus={autoFocus}
        testId={testId}
      />
    </FormField>
  );
}

/**
 * Grid-style keys for a form: Enter moves to the next field and submits on the last one, Shift+Enter goes back one
 * field, Ctrl+Enter (also in a textarea) and Ctrl+S / F6 submit from anywhere. A button, a checkbox, a radio, a file
 * picker and a textarea (plain Enter is a new line) keep their own Enter.
 */
export function walkForm(e: KeyboardEvent) {
  const form = e.currentTarget as HTMLFormElement;
  // a portalled child dialog bubbles its keys through the React tree: only this form's own fields count
  if (!ownsTarget(form, e.target)) return;
  const target = e.target as HTMLElement;
  // Ctrl+S, or F6 as in Tahesab's forms, submits from anywhere; so does Ctrl+Enter
  const save = matchKey(e.nativeEvent, "save") || e.key === "F6" || (e.key === "Enter" && (e.ctrlKey || e.metaKey));
  if (save) {
    e.preventDefault();
    form.requestSubmit();
    return;
  }
  if (e.key !== "Enter" || e.altKey || !["INPUT", "SELECT"].includes(target.tagName)) return;
  if (target instanceof HTMLInputElement && ["checkbox", "radio", "button", "submit", "file"].includes(target.type))
    return;
  e.preventDefault();
  const fields = formFields(form);
  const at = fields.indexOf(target);
  if (e.shiftKey) {
    fields[at - 1]?.focus();
    return;
  }
  const next = fields[at + 1];
  if (next) next.focus();
  else form.requestSubmit();
}

/** Alt+N opens the screen's new-record form. */
export function useNewKey(onNew: () => void, enabled: boolean) {
  const ref = useRef(onNew);
  useEffect(() => {
    ref.current = onNew;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!matchKey(e, "newRecord")) return;
      e.preventDefault();
      ref.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** Asks for the mandatory reason before a gold document is voided; nothing is deleted. */
export function VoidDialog({
  description,
  pending,
  onClose,
  onSubmit,
  testId,
}: {
  description: string;
  pending: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
  testId: string;
}) {
  const t = useT();
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.voucher.void")}
      description={description}
      submitLabel={t("gold.voucher.void")}
      pending={pending}
      onSubmit={() => {
        setTried(true);
        if (reason.trim()) onSubmit(reason.trim());
      }}
      testId={testId}
    >
      <TextField
        label={t("gold.conversion.void_reason")}
        example={t("gold.example.void_reason")}
        value={reason}
        onChange={setReason}
        error={tried && !reason.trim() ? t("gold.validation.required") : undefined}
        required
        autoFocus
        testId={`${testId}-reason`}
      />
    </FormDialog>
  );
}
