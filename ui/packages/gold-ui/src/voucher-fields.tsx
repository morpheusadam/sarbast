import type { MessageKey } from "@sarbast/i18n";
import { Checkbox, cn } from "@sarbast/ui-kit";
import { useGoldT } from "./lib";
import { TextField } from "./ui";
import { EXTRAS } from "./voucher-tabs";

/** One recorded input of a voucher sub-type (a cheque number, a lab name, a stone count...): a text, number, date or tick. */
export function ExtraField({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
}) {
  const t = useGoldT();
  const type = EXTRAS[id] ?? "text";
  const label = t(`gold.voucher.f.${id}` as MessageKey);
  if (type === "check") {
    return (
      <label className="flex min-h-11 items-center gap-2 self-end text-small font-medium">
        <Checkbox
          checked={value === "1"}
          onCheckedChange={(on) => onChange(on === true ? "1" : "")}
          aria-label={label}
          data-testid={`voucher-x-${id}`}
        />
        {label}
      </label>
    );
  }
  return (
    <TextField
      label={label}
      value={value}
      onChange={onChange}
      type={type === "date" ? "date" : "text"}
      dir={type === "text" ? undefined : "ltr"}
      inputMode={type === "dec" ? "decimal" : type === "int" ? "numeric" : undefined}
      example={
        type === "dec"
          ? t("gold.example.amount")
          : type === "int"
            ? t("gold.example.count")
            : type === "text"
              ? t("gold.example.ref")
              : undefined
      }
      error={error}
      testId={`voucher-x-${id}`}
    />
  );
}

/** A row of pill buttons used for the voucher tabs and the radio sub-types. */
export function Pills({
  items,
  value,
  onPick,
  role,
  label,
  prefix,
}: {
  items: readonly { id: string; label: string }[];
  value: string;
  onPick: (id: string) => void;
  role: "tab" | "radio";
  label: string;
  prefix: string;
}) {
  return (
    <div
      role={role === "tab" ? "tablist" : "radiogroup"}
      aria-label={label}
      className="flex flex-wrap gap-1.5"
      data-testid={`${prefix}s`}
    >
      {items.map((x) => {
        const on = x.id === value;
        return (
          <button
            key={x.id}
            type="button"
            role={role}
            aria-selected={role === "tab" ? on : undefined}
            aria-checked={role === "radio" ? on : undefined}
            data-testid={`${prefix}-${x.id}`}
            onClick={() => onPick(x.id)}
            className={cn(
              "min-h-9 rounded-full border px-3 text-small",
              on ? "border-primary bg-primary/10 font-medium" : "hover:bg-accent",
            )}
          >
            {x.label}
          </button>
        );
      })}
    </div>
  );
}
