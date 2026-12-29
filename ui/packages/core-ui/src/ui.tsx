import { currencyScale, dirOf, type MessageKey, useCalendar, useDigitSet, useLocale, useT } from "@sarbast/i18n";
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
  FormField,
  focusFirstInvalid,
  focusNextField,
  formFields,
  ownsTarget,
  useFocusReturn,
  Input,
  NativeSelect,
  foldNumberText,
  NumberInput,
  SearchSelect,
  PageHeader,
  SuggestInput,
} from "@sarbast/ui-kit";
import { decIsZero, decToMinorExact, type IntStr, intStr, parseUserDecimal, toUserDecimal } from "@sarbast/client-core";
import { type ComponentProps, type FormEvent, type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { dateAlert } from "./lib";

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

/**
 * Enter on a text-like field moves to the next field of the form (G-C5); on the last field it is left alone so the
 * form submits; Shift+Enter walks back, Ctrl+Enter submits from anywhere. Fields that already handled Enter (lookups, number inputs, textareas, buttons) are skipped.
 */
export function walkFormEnter(e: KeyboardEvent<HTMLFormElement>): void {
  if (e.key !== "Enter" || e.defaultPrevented || e.altKey) return;
  // Ctrl+Enter submits from any field, a textarea included
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    e.currentTarget.requestSubmit();
    return;
  }
  const el = e.target;
  // a portalled child dialog bubbles its keys through the React tree: only this form's own fields count (F14)
  if (!ownsTarget(e.currentTarget, el)) return;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) return;
  if (el instanceof HTMLInputElement && ["checkbox", "radio", "button", "submit", "file"].includes(el.type)) return;
  if (el.getAttribute("role") === "combobox" && el.getAttribute("aria-expanded") === "true") return;
  if (e.shiftKey) {
    // Shift+Enter walks one field back
    const fields = formFields(e.currentTarget);
    const prev = fields[fields.indexOf(el) - 1];
    if (prev) {
      e.preventDefault();
      prev.focus();
    }
    return;
  }
  if (focusNextField(el)) e.preventDefault();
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
  extraActions,
  cancelLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Extra footer buttons placed before the submit button. */
  extraActions?: ReactNode;
  submitLabel: string;
  /** Replaces the default Cancel caption (Tahesab: Exit Esc). */
  cancelLabel?: string;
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
    const form = e.currentTarget;
    onSubmit();
    requestAnimationFrame(() => focusFirstInvalid(form));
  };
  // G-C5: Enter walks to the next field and submits on the last one (the form's own submit does the rest).
  const walk = (e: KeyboardEvent<HTMLFormElement>) => walkFormEnter(e);
  // G-C5: the first field takes focus when the dialog opens, unless a field (autoFocus) already has it.
  const focusFirst = (form: HTMLFormElement | null) => {
    if (!form) return;
    requestAnimationFrame(() => {
      if (
        form.contains(document.activeElement) &&
        document.activeElement !== form &&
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
        <form ref={focusFirst} onSubmit={submit} onKeyDown={walk} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {cancelLabel ?? t("core.common.cancel")}
            </Button>
            {extraActions}
            <Button type="submit" disabled={pending}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Asks for the mandatory reason before a document is voided or reversed; nothing is deleted. */
export function ReasonDialog({
  title,
  description,
  submitLabel,
  pending,
  error,
  onClose,
  onSubmit,
  testId,
}: {
  title: string;
  description?: string;
  submitLabel: string;
  pending?: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (reason: string) => void;
  testId?: string;
}) {
  const t = useT();
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={description}
      submitLabel={submitLabel}
      pending={pending}
      onSubmit={() => {
        setTried(true);
        if (reason.trim()) onSubmit(reason.trim());
      }}
      testId={testId}
    >
      <TextField
        example={t("core.cua.ex.reason")}
        label={t("core.document.reason")}
        value={reason}
        onChange={setReason}
        error={tried && !reason.trim() ? t("core.validation.required") : undefined}
        required
        autoFocus
        testId={testId ? `${testId}-reason` : undefined}
      />
      {error ? (
        <p role="alert" className="text-small text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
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
  fieldUnit,
  entry,
  history,
  className,
  testId,
  autoFocus,
  suggestions,
  warnDate,
  disabled,
  example,
  noExample,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  hint?: string;
  /** Document date fields: show the date alert when the date is not today. */
  warnDate?: boolean;
  required?: boolean;
  type?: "text" | "date" | "tel" | "password" | "search";
  dir?: "ltr" | "rtl" | "auto";
  inputMode?: "decimal" | "numeric" | "tel" | "text";
  /** Decimal fields that may be negative: brackets such as (500) mean -500. */
  signed?: boolean;
  /** The unit this decimal field stores; a typed "5000 تومان" in a rial field becomes 50000. */
  fieldUnit?: "rial" | "toman";
  /** Spreadsheet-style input (Settings): "money" fields take `*`, k/m/b, 1e3 and formulas; "number" fields formulas. */
  entry?: "money" | "number";
  /** Key for this device's recent values; false keeps none. Defaults to the label. */
  history?: string | false;
  className?: string;
  testId?: string;
  autoFocus?: boolean;
  /** Read-only display of a value the user cannot change. */
  disabled?: boolean;
  /** Names offered while typing; free text stays allowed. */
  suggestions?: readonly string[];
  /** R1: example text shown as the placeholder while example hints are on (text, number, tel and search fields). */
  example?: string;
  /** Marker for the placeholder lint (G-A15): this field deliberately has no example (generic or sensitive field). */
  noExample?: boolean;
}) {
  const id = useId();
  const decimalMark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const numeric = type === "text" && inputMode === "decimal";
  const textual = type === "text" && (inputMode === undefined || inputMode === "text");
  // G-C4: phone / numeric-code fields take Persian and Arabic digits and separators too; the value is stored as ASCII.
  const digitsLike = type === "tel" || inputMode === "tel" || inputMode === "numeric";
  const t = useT();
  const alert = warnDate && type === "date" ? dateAlert(value) : null;
  const shownHint = alert ? t(alert === "far" ? "core.alert.date_far" : "core.alert.date_not_today") : hint;
  return (
    <FormField label={label} htmlFor={id} error={error} hint={shownHint} required={required} className={className}>
      {type === "date" ? (
        <DateBox
          id={id}
          value={value}
          required={required}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : shownHint ? `${id}-hint` : undefined}
          data-testid={testId}
          onChange={onChange}
          {...(noExample ? { example: "" } : {})}
        />
      ) : numeric ? (
        <NumberInput
          id={id}
          required={required}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : shownHint ? `${id}-hint` : undefined}
          data-testid={testId}
          dir={dir ?? "ltr"}
          inputMode="decimal"
          example={example}
          value={value}
          signed={signed}
          fieldUnit={fieldUnit}
          spreadsheet={entry}
          decimalMark={decimalMark}
          onValueChange={onChange}
        />
      ) : textual ? (
        <SuggestInput
          id={id}
          required={required}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : shownHint ? `${id}-hint` : undefined}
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
          dir={dir ?? (type === "tel" ? "ltr" : "auto")}
          example={example}
          inputMode={inputMode}
          value={value}
          required={required}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : shownHint ? `${id}-hint` : undefined}
          data-testid={testId}
          list={suggestions?.length ? `${id}-list` : undefined}
          onChange={(e) => onChange(digitsLike ? foldNumberText(e.target.value) : e.target.value)}
        />
      )}
      {suggestions?.length ? (
        <datalist id={`${id}-list`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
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
  searchable,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly { value: string; label: string; search?: string }[];
  error?: string | null;
  required?: boolean;
  placeholder?: string;
  className?: string;
  testId?: string;
  /** G-C3/G-C8: type to search (fa/ar spellings and digits folded); use for entity lists (customers, accounts, items). */
  searchable?: boolean;
}) {
  const id = useId();
  const t = useT();
  if (searchable) {
    return (
      <FormField label={label} htmlFor={id} error={error} required={required} className={className}>
        <SearchSelect
          id={id}
          options={options}
          value={value}
          onChange={onChange}
          label={label}
          placeholder={placeholder}
          empty={t("kit.no_results")}
          invalid={!!error}
          testId={testId}
        />
      </FormField>
    );
  }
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
 * User-typed amount (Persian or Latin digits, either separator) to minor units
 * as an integer string; `null` when it is not a number. Pure string arithmetic.
 */
/** Plain decimal digits of an amount, for files a spreadsheet reads. */
export function plainAmount(money: { unit: string; minor: string }): string {
  const scale = currencyScale(money.unit);
  if (!scale) return money.minor;
  const sign = money.minor.startsWith("-") ? "-" : "";
  const digits = money.minor.replace("-", "").padStart(scale + 1, "0");
  return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

export function toMinor(text: string, unit: string): IntStr | null {
  const parsed = parseUserDecimal(text);
  if (parsed === null) return null;
  const minor = decToMinorExact(parsed, currencyScale(unit));
  return minor === null ? null : intStr(minor);
}

/** Validation for a positive amount field; returns an error key or null. */
export function amountError(text: string, unit: string, allowZero = false): MessageKey | null {
  if (!text.trim()) return "core.validation.required";
  const minor = toMinor(text, unit);
  if (minor === null) return "core.validation.number";
  if (minor.startsWith("-") || (!allowZero && decIsZero(minor))) return "core.validation.positive";
  return null;
}

/** Inline label/value list used on detail screens. */
export function Facts({ items }: { items: readonly { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 md:grid-cols-2 xl:grid-cols-4">
      {items.map((f) => (
        <div key={f.label} className="flex flex-col gap-0.5">
          <dt className="text-caption text-muted-foreground">{f.label}</dt>
          <dd className="font-medium">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
