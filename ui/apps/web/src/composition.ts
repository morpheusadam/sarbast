/**
 * Composition root (Handbook §2.3, L6): the only file that names gold-ui and
 * picks the Transport. Branches on the build mode are static, so the mock
 * backend is dropped from web and tauri bundles (checked by scripts/check-bundle.mjs).
 */
import { HttpTransport, TauriTransport } from "@sarbast/client-core";
import { coreModule } from "@sarbast/core-ui";
import { goldModule } from "@sarbast/gold-ui";
import type { Transport, UiModule } from "@sarbast/sdk";
import type { HistoryKind } from "@sarbast/shell";

export const modules: readonly UiModule[] = [coreModule, goldModule];

export const historyKind: HistoryKind = import.meta.env.MODE === "tauri" ? "hash" : "browser";

export async function createTransport(): Promise<Transport> {
  if (import.meta.env.MODE === "mock") {
    const { MockTransport } = await import("@sarbast/mock-backend");
    return new MockTransport();
  }
  if (import.meta.env.MODE === "tauri") return new TauriTransport();
  return new HttpTransport(import.meta.env.VITE_API_BASE ?? "/api");
}
