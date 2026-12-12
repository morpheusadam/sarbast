import { useT } from "@sarbast/i18n";
import { hashPrintLock, runPrintGate } from "@sarbast/ui-kit";
import { useCoreQuery } from "./lib";

export { hashPrintLock };

/**
 * Returns a gate: `ask(go)` runs `go` at once, or after the print password
 * when the company set one. A soft lock against casual printing, not a security boundary.
 */
export function usePrintGate(lock: string | undefined): (go: () => void) => void {
  const t = useT();
  return (go) => {
    void runPrintGate(lock, { ask: t("core.print.lock_ask"), wrong: t("core.print.lock_wrong") }, go);
  };
}
/** A print function that asks for the print password first when one is set. */
export function usePrintLocked(lock: string | undefined): () => void {
  const ask = usePrintGate(lock);
  return () => ask(() => window.print());
}
/** Same gate, reading the company print password itself (for screens that do not load print settings). */
export function useCompanyPrintGate(): (go: () => void) => void {
  const settings = useCoreQuery("core.settings.get", {}).data;
  return usePrintGate(settings?.print?.lock);
}
