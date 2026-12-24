import type { Metal } from "@sarbast/client-gold";
import { useT } from "@sarbast/i18n";
import { METALS } from "./lib";
import { LookupField } from "./ui";

export function MetalField({
  value,
  onChange,
  testId,
}: {
  value: Metal;
  onChange: (metal: Metal) => void;
  testId: string;
}) {
  const t = useT();
  return (
    <LookupField
      label={t("gold.metal.label")}
      value={value}
      onChange={(v) => onChange(v as Metal)}
      options={METALS.map((m) => ({ value: m, label: t(`gold.metal.${m}`) }))}
      testId={testId}
    />
  );
}
