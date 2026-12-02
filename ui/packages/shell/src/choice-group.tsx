import { ToggleGroup, ToggleGroupItem } from "@sarbast/ui-kit";
import { useId } from "react";

/** Single-choice segmented control (cannot be cleared). */
export function ChoiceGroup<V extends string>({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: V;
  options: ReadonlyArray<{ value: V; label: string; lang?: string }>;
  onChange: (value: V) => void;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="text-small font-medium text-muted-foreground">
        {label}
      </span>
      <ToggleGroup
        aria-labelledby={id}
        data-testid={testId}
        variant="outline"
        className="flex-wrap"
        value={[value]}
        onValueChange={(next) => {
          const v = next[0] as V | undefined;
          if (v) onChange(v);
        }}
      >
        {options.map((o) => (
          <ToggleGroupItem key={o.value} value={o.value} lang={o.lang} className="min-h-touch px-3">
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
