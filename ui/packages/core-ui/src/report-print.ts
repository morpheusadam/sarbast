import { useSyncExternalStore } from "react";

/** How one report prints on this device: own title, footer line, totals row. */
export type PrintSettings = { title: string; footer: string; totals: boolean };
export const DEFAULT_PRINT: PrintSettings = { title: "", footer: "", totals: true };

const KEY = "sarbast.report-print";
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Record<string, PrintSettings> } | null = null;

function all(): Record<string, PrintSettings> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    /* storage blocked: defaults only */
  }
  if (cache && cache.raw === raw) return cache.value;
  const value: Record<string, PrintSettings> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") {
      for (const [id, v] of Object.entries(parsed as Record<string, Partial<PrintSettings>>)) {
        value[id] = { ...DEFAULT_PRINT, ...v };
      }
    }
  } catch {
    /* damaged value: start again */
  }
  cache = { raw, value };
  return value;
}

export function savePrintSettings(id: string, next: PrintSettings): void {
  const rest = { ...all() };
  if (next.title.trim() || next.footer.trim() || !next.totals) rest[id] = next;
  else delete rest[id];
  try {
    localStorage.setItem(KEY, JSON.stringify(rest));
  } catch {
    /* storage blocked: not kept */
  }
  cache = null;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Print settings of one report; the same object until they change. */
export function usePrintSettings(id: string): PrintSettings {
  return useSyncExternalStore(
    subscribe,
    () => all()[id] ?? DEFAULT_PRINT,
    () => DEFAULT_PRINT,
  );
}

/**
 * Opens the print window for what is on the page, with the document called `name`: "Save as PDF"
 * there gives the file `<name>.pdf`, in the browser and in the Windows program alike.
 */
export function savePaperAsPdf(name: string): void {
  const title = document.title;
  window.addEventListener("afterprint", () => (document.title = title), { once: true });
  document.title = name;
  window.print();
}
