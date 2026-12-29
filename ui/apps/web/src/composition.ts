/**
 * Composition root (Handbook §2.3, L6): the only file that names gold-ui and
 * picks the Transport. Branches on the build mode are static, so the mock
 * backend is dropped from web and tauri bundles (checked by scripts/check-bundle.mjs).
 * The `sotun` mode talks to a real sarbast-server through client-sotun; only it loads the login gate.
 */
import { HttpTransport, TauriTransport } from "@sarbast/client-core";
import { coreModule } from "@sarbast/core-ui";
import { goldModule } from "@sarbast/gold-ui";
import type { Transport, UiModule } from "@sarbast/sdk";
import type { HistoryKind } from "@sarbast/shell";
import type { ComponentType, ReactNode } from "react";

export const modules: readonly UiModule[] = [coreModule, goldModule];

export const historyKind: HistoryKind = import.meta.env.MODE === "tauri" ? "hash" : "browser";

export async function createTransport(): Promise<Transport> {
  if (import.meta.env.MODE === "mock") {
    const { MockTransport } = await import("@sarbast/mock-backend");
    // test hook: pick the demo company's edition (the demo is a gold shop by default)
    const edition = localStorage.getItem("sarbast.mock.edition");
    return new MockTransport({
      fresh: localStorage.getItem("sarbast.mock.fresh") === "1",
      // the Sales & Inventory edition is shown with its own household goods shop
      demo: localStorage.getItem("sarbast.mock.demo") === "classic" ? undefined : "shop",
      edition:
        edition === "general" || edition === "inventory" || edition === "gold" || edition === "unset"
          ? edition
          : undefined,
    });
  }
  if (import.meta.env.MODE === "tauri") return new TauriTransport();
  if (import.meta.env.MODE === "sotun") {
    const { SotunTransport } = await import("@sarbast/client-sotun");
    return new SotunTransport({ base: import.meta.env.VITE_API_BASE ?? "/api" });
  }
  return new HttpTransport(import.meta.env.VITE_API_BASE ?? "/api");
}

/** Sign-in and company gate placed around the app; `null` in every mode that has no login. */
export async function loadGate(): Promise<ComponentType<{ transport: Transport; children: ReactNode }> | null> {
  if (import.meta.env.MODE !== "sotun") return null;
  return (await import("./sotun/LoginGate")).LoginGate;
}
