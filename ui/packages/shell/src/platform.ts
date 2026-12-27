import { dirOf, getAppLocale, getDigitSet } from "@sarbast/i18n";

export type Platform = "desktop" | "android" | "ios" | "web";

/**
 * Platform for token selection only (radius, touch target). Never used for
 * feature switches. `desktop` is reserved for the Tauri shell (deferred).
 */
export function detectPlatform(userAgent: string, mode: string): Platform {
  if (mode === "tauri") return "desktop";
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  return "web";
}

/** Set once before the first render so the first paint already has the right direction and tokens. */
export function applyInitialAttributes(root: HTMLElement, platform: Platform): void {
  const locale = getAppLocale();
  root.lang = locale;
  root.dir = dirOf(locale);
  root.dataset.platform = platform;
  root.dataset.digits = getDigitSet();
  try {
    const raw = globalThis.localStorage?.getItem("sarbast.prefs");
    const saved = raw
      ? (JSON.parse(raw) as { state?: { theme?: string; density?: string; classicLayout?: boolean } }).state
      : undefined;
    root.dataset.theme = saved?.theme ?? "light";
    root.dataset.density = saved?.density ?? "compact";
    root.dataset.ui = saved?.classicLayout ? "classic" : "current";
  } catch {
    root.dataset.theme = "light";
    root.dataset.density = "compact";
    root.dataset.ui = "current";
  }
}
