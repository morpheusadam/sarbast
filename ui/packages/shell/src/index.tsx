import type { Transport, UiModule } from "@sarbast/sdk";
import { RouterProvider } from "@tanstack/react-router";
import { useState } from "react";
import { AppProviders } from "./providers";
import { ModuleRegistryProvider } from "./registry";
import { createAppRouter, type HistoryKind } from "./router";

export type { FormFactor } from "./form-factor";
export type { Platform } from "./platform";
export { applyInitialAttributes, detectPlatform } from "./platform";
export type { MenuEntry, MenuLeaf } from "./nav";
export { activeMenu, menuLeaves, resolveMenu } from "./nav";
export type { Density, Theme } from "./prefs";
export { usePrefs } from "./prefs";
export type { HistoryKind };

export interface AppProps {
  transport: Transport;
  modules: readonly UiModule[];
  history: HistoryKind;
  /** Start path for memory history (Storybook, tests). */
  initialPath?: string;
}

/** The whole application shell. The app's composition root supplies transport and modules. */
export function App({ transport, modules, history, initialPath }: AppProps) {
  const [router] = useState(() => createAppRouter(modules, history, initialPath));
  return (
    <AppProviders transport={transport}>
      <ModuleRegistryProvider modules={modules}>
        <RouterProvider router={router} />
      </ModuleRegistryProvider>
    </AppProviders>
  );
}
