import { capCall, capQuery, useCoreClient } from "@sarbast/client-core";
import { type ColumnSets, setColumnSets, setColumnSharer } from "@sarbast/ui-kit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

/** Keeps the company's per-list column sets (TP-054) in the table kit and lets a table share its own. */
export function useCompanyColumnSets(enabled: boolean): void {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const settings = useQuery({ ...capQuery(client, "core.settings.get", {}), enabled });
  const current = useRef<ColumnSets>({});
  const sets = settings.data?.columns;
  useEffect(() => {
    current.current = sets ?? {};
    setColumnSets(current.current);
  }, [sets]);
  useEffect(() => {
    if (!enabled) return;
    setColumnSharer((key, hidden) => {
      const next = { ...current.current };
      if (hidden === null) delete next[key];
      else next[key] = hidden;
      void capCall(
        client,
        "core.settings.save",
        { section: "columns", value: next },
        {
          idempotencyKey: globalThis.crypto?.randomUUID?.(),
        },
      )
        .then(() => queryClient.invalidateQueries({ queryKey: ["cap"] }))
        .catch(() => undefined);
    });
    return () => setColumnSharer(null);
  }, [enabled, client, queryClient]);
}
