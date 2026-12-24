import type { Ref } from "react";
import { matchesText } from "../../lib/text";
import { Lookup, type LookupOption } from "./lookup";
import { focusNextField } from "./smart-inputs";

export interface SearchSelectOption {
  value: string;
  label: string;
  /** Extra words matched while typing (code, phone). */
  search?: string;
}

/** Same `{value,label}` shape as a native select, as lookup rows (one column). */
export function toLookupOptions(options: readonly SearchSelectOption[]): LookupOption[] {
  return options.map((o) => ({ id: o.value, label: o.label, search: o.search, cells: [o.label] }));
}

/** The options a typed query keeps: fa/ar folded (ی/ي, ک/ك, digits), any word order. */
export function filterSearchSelect(options: readonly SearchSelectOption[], query: string): SearchSelectOption[] {
  return options.filter((o) => matchesText(`${o.label} ${o.search ?? ""}`, query));
}

/**
 * A searchable select for long entity lists (customers, accounts, items): drop-in for a native select with the
 * same `{value,label}` options. Typing matches Persian/Arabic spellings and digits alike; Enter picks and moves on.
 */
export function SearchSelect({
  options,
  value,
  onChange,
  onNext,
  label,
  placeholder,
  empty,
  invalid,
  autoFocus,
  className,
  testId,
  id,
  ref,
}: {
  options: readonly SearchSelectOption[];
  value: string;
  onChange: (value: string) => void;
  /** Enter on a chosen value; defaults to focusing the next field. */
  onNext?: () => void;
  label: string;
  placeholder?: string;
  /** Text shown when nothing matches. */
  empty: string;
  invalid?: boolean;
  autoFocus?: boolean;
  className?: string;
  testId?: string;
  id?: string;
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <Lookup
      options={toLookupOptions(options)}
      columns={[{ label }]}
      value={value}
      onSelect={onChange}
      onNext={
        onNext ??
        (() => {
          const el = document.activeElement;
          if (el instanceof HTMLElement) focusNextField(el);
        })
      }
      label={label}
      placeholder={placeholder}
      empty={empty}
      invalid={invalid}
      autoFocus={autoFocus}
      className={className}
      testId={testId}
      id={id}
      ref={ref}
    />
  );
}
