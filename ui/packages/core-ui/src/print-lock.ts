import { useT } from "@sarbast/i18n";
import { useCoreQuery } from "./lib";

/** SHA-256 hex of a print password; the clear text is never stored. */
export async function hashPrintLock(pin: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pin));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Returns a gate: `ask(go)` runs `go` at once, or after the print password
 * when the company set one. A soft lock against casual printing, not a security boundary.
 */
export function usePrintGate(lock: string | undefined): (go: () => void) => void {
  const t = useT();
  return (go) => {
    void (async () => {
      if (lock) {
        const pin = window.prompt(t("core.print.lock_ask"));
        if (pin === null) return;
        if ((await hashPrintLock(pin)) !== lock) {
          window.alert(t("core.print.lock_wrong"));
          return;
        }
      }
      go();
    })();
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
