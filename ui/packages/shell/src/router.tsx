import type { UiModule } from "@sarbast/sdk";
import {
  createBrowserHistory,
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  type RouterHistory,
} from "@tanstack/react-router";
import { MoreScreen, ShellLayout } from "./layout";

export type HistoryKind = "browser" | "hash" | "memory";

function makeHistory(kind: HistoryKind, initialPath: string): RouterHistory {
  if (kind === "hash") return createHashHistory();
  if (kind === "memory") return createMemoryHistory({ initialEntries: [initialPath] });
  return createBrowserHistory();
}

/** Code-based routes built from the module manifests; every M0 route is empty except home. */
export function createAppRouter(modules: readonly UiModule[], kind: HistoryKind, initialPath = "/") {
  const rootRoute = createRootRoute({ component: () => <ShellLayout modules={modules} /> });
  const moduleRoutes = modules
    .flatMap((m) => m.routes)
    .map((r) => {
      const Screen = r.component;
      return createRoute({ getParentRoute: () => rootRoute, path: r.path, component: () => <Screen /> });
    });
  const more = createRoute({
    getParentRoute: () => rootRoute,
    path: "/more",
    component: () => <MoreScreen modules={modules} />,
  });
  return createRouter({
    routeTree: rootRoute.addChildren([...moduleRoutes, more]),
    history: makeHistory(kind, initialPath),
    defaultNotFoundComponent: () => null,
  });
}
