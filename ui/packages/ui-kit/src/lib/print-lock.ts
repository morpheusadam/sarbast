/** SHA-256 hex of a print password; the clear text is never stored. */
export async function hashPrintLock(pin: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pin));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Runs `go` at once, or after the print password when `lock` is set.
 * A soft lock against casual printing, not a security boundary.
 */
export async function runPrintGate(
  lock: string | undefined,
  texts: { ask: string; wrong: string },
  go: () => void,
): Promise<void> {
  if (lock) {
    const pin = window.prompt(texts.ask);
    if (pin === null) return;
    if ((await hashPrintLock(pin)) !== lock) {
      window.alert(texts.wrong);
      return;
    }
  }
  go();
}
