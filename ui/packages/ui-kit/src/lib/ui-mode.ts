/**
 * Simple / Advanced mode (D12): Simple hides the accountant's tools (manual journal, audit view, import,
 * developer pages and the advanced settings group). It is a per-device choice, never an edition switch.
 */
import { getDevicePref, setDevicePref, useDevicePref } from "./device-prefs";

export type UiMode = "simple" | "advanced";
const NAME = "ui.mode";

function asMode(v: string): UiMode {
  return v === "simple" ? "simple" : "advanced";
}

export function useUiMode(): [UiMode, (mode: UiMode) => void] {
  const [raw, set] = useDevicePref<string>(NAME, "advanced");
  return [asMode(raw), (m) => set(m)];
}

export function getUiMode(): UiMode {
  return asMode(getDevicePref<string>(NAME, "advanced"));
}

export function setUiMode(mode: UiMode): void {
  setDevicePref<string>(NAME, mode);
}
