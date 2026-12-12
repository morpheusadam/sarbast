import { useT } from "@sarbast/i18n";

/** SHA-256 hex of a print password; the clear text is never stored. */
export async function hashPrintLock(pin: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pin));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Returns a print function that first asks for the print password when the
 * company set one. A soft lock against casual printing, not a security boundary.
 */
export function usePrintLocked(lock: string | undefined): () => void {
  const t = useT();
  return () => {
    void (async () => {
      if (lock) {
        const pin = window.prompt(t("core.print.lock_ask"));
        if (pin === null) return;
        if ((await hashPrintLock(pin)) !== lock) {
          window.alert(t("core.print.lock_wrong"));
          return;
        }
      }
      window.print();
    })();
  };
}
