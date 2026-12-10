import { type DraftScope, DraftScopeContext } from "@sarbast/sdk";
import { type ReactNode, useEffect, useMemo } from "react";
import { useDrafts } from "./drafts";

/** Gives a draft route its tab; `path` is fixed for the life of the screen (the router keys it). */
export function DraftRoute({ path, titleKey, children }: { path: string; titleKey: string; children: ReactNode }) {
  const open = useDrafts((s) => s.open);
  useEffect(() => open(path, titleKey), [open, path, titleKey]);
  const scope = useMemo<DraftScope>(
    () => ({
      get: (field) => useDrafts.getState().tabs.find((tab) => tab.path === path)?.values[field],
      set: (field, value) => useDrafts.getState().setValue(path, field, value),
      close: () => useDrafts.getState().close(path),
      setTitle: (label) => useDrafts.getState().setLabel(path, label),
    }),
    [path],
  );
  return <DraftScopeContext.Provider value={scope}>{children}</DraftScopeContext.Provider>;
}
