import { type ReactNode, useId } from "react";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { useDevicePref } from "../../lib/device-prefs";
import { clampInt } from "../../lib/device-prefs";

/** A titled group of settings (a Tahesab group box) with a short hint line. */
export function PrefGroup({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-2 rounded-lg border p-3">
      <legend className="px-1 text-caption font-medium text-muted-foreground">{title}</legend>
      {hint ? <p className="text-caption text-muted-foreground">{hint}</p> : null}
      {children}
    </fieldset>
  );
}

/** A device preference shown as a check box with its label. */
export function PrefCheck({
  name,
  label,
  hint,
  fallback = false,
}: {
  name: string;
  label: string;
  hint?: string;
  fallback?: boolean;
}) {
  const id = useId();
  const [value, set] = useDevicePref<boolean>(name, fallback);
  return (
    <div className="flex items-start gap-2 text-small" data-pref={name}>
      <Checkbox id={id} checked={value} onCheckedChange={(v) => set(v === true)} data-testid={`pref-${name}`} />
      <label htmlFor={id} className="leading-snug">
        {label}
        {hint ? <span className="block text-caption text-muted-foreground">{hint}</span> : null}
      </label>
    </div>
  );
}

/** A device preference that is a whole number in a range, e.g. «days left to a cheque's due date». */
export function PrefNumber({
  name,
  label,
  min,
  max,
  fallback,
}: {
  name: string;
  label: string;
  min: number;
  max: number;
  fallback: number;
}) {
  const id = useId();
  const [value, set] = useDevicePref<number>(name, fallback);
  return (
    <div className="flex items-center justify-between gap-3 text-small" data-pref={name}>
      <label htmlFor={id}>{label}</label>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        className="w-24"
        dir="ltr"
        value={value}
        onChange={(e) => set(clampInt(e.target.value, min, max, fallback))}
        data-testid={`pref-${name}`}
      />
    </div>
  );
}

/** A device preference chosen from a few text options. */
export function PrefChoice({
  name,
  label,
  hint,
  options,
  fallback,
}: {
  name: string;
  label: string;
  hint?: string;
  options: readonly { value: string; label: string }[];
  fallback: string;
}) {
  const id = useId();
  const [value, set] = useDevicePref<string>(name, fallback);
  return (
    <div className="flex items-center justify-between gap-3 text-small" data-pref={name}>
      <label htmlFor={id}>
        {label}
        {hint ? <span className="block text-caption text-muted-foreground">{hint}</span> : null}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => set(e.target.value)}
        className="h-9 min-w-32 rounded-md border bg-background px-2"
        data-testid={`pref-${name}`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A device preference that is free text, e.g. an address or a name. */
export function PrefText({
  name,
  label,
  fallback = "",
  dir,
  example,
}: {
  name: string;
  label: string;
  fallback?: string;
  dir?: "ltr" | "rtl";
  /** R1 example hint shown as placeholder while hints are on. */
  example?: string;
}) {
  const id = useId();
  const [value, set] = useDevicePref<string>(name, fallback);
  return (
    <div className="flex items-center justify-between gap-3 text-small" data-pref={name}>
      <label htmlFor={id}>{label}</label>
      <Input
        id={id}
        className="w-56"
        dir={dir}
        example={example}
        value={value}
        onChange={(e) => set(e.target.value)}
        data-testid={`pref-${name}`}
      />
    </div>
  );
}

/** A device preference that is a colour (#rrggbb). */
export function PrefColor({ name, label, fallback = "#ffffff" }: { name: string; label: string; fallback?: string }) {
  const id = useId();
  const [value, set] = useDevicePref<string>(name, fallback);
  return (
    <div className="flex items-center justify-between gap-3 text-small" data-pref={name}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="color"
        value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback}
        onChange={(e) => set(e.target.value)}
        className="h-9 w-16 cursor-pointer rounded-md border bg-background p-1"
        data-testid={`pref-${name}`}
      />
    </div>
  );
}
