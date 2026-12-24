import { useT } from "@sarbast/i18n";
import { FormField, hintPlaceholder, Lookup, useExampleHints } from "@sarbast/ui-kit";
import { useId } from "react";

/**
 * LookupField for the first field of a form: same searchable picker, but it takes the cursor when the form opens.
 */
export function PickField({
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
