import { capQuery, useCoreClient } from "@sarbast/client-core";
import { baseUnit } from "@sarbast/i18n";
import { useQuery } from "@tanstack/react-query";
export function useBaseUnit(): string {
  const units = useQuery(capQuery(useCoreClient(), "core.currency.list", {}));
  return (units.data ?? []).find((u) => u.base)?.code ?? baseUnit();
}
