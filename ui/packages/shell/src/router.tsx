import { type MessageKey, useT } from "@sarbast/i18n";
import { type ModuleRoute, type RouteLayout, type UiModule, useModules } from "@sarbast/sdk";
import { Button, EmptyState } from "@sarbast/ui-kit";
import {
  createBrowserHistory,
  createHashHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  type RouterHistory,
} from "@tanstack/react-router";
import { Compass, PowerOff } from "lucide-react";
import { MoreScreen, ShellLayout } from "./layout";

export type HistoryKind = "browser" | "hash" | "memory";

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    layout?: RouteLayout;
    titleKey?: string;
    moduleId?: string;
  }
}

function makeHistory(kind: HistoryKind, initialPath: string): RouterHistory {
  if (kind === "hash") return createHashHistory();
  if (kind === "memory") return createMemoryHistory({ initialEntries: [initialPath] });
  return createBrowserHistory();
}

function ModuleOff({ moduleKey }: { moduleKey: string }) {
  const t = useT();
  return (
    <section className="p-4 md:p-6">
      <EmptyState icon={PowerOff} title={t("shell.module_off.title", { module: t(moduleKey as MessageKey) })}>
        <p>{t("shell.module_off.body")}</p>
        <Button className="mt-4" render={<Link to="/settings/$section" params={{ section: "modules" }} />}>
          {t("shell.module_off.action")}
        </Button>
      </EmptyState>
    </section>
  );
}

function NotFound() {
  const t = useT();
  return (
    <section className="p-4 md:p-6">
      <EmptyState icon={Compass} title={t("shell.not_found.title")}>
        <p>{t("shell.not_found.body")}</p>
        <Button className="mt-4" render={<Link to="/" />}>
          {t("shell.nav.home")}
        </Button>
      </EmptyState>
    </section>
  );
}

function Guarded({ module, route }: { module: UiModule; route: ModuleRoute }) {
  const registry = useModules();
  const Screen = route.component;
  if (!registry.isEnabled(module.id)) return <ModuleOff moduleKey={module.labelKey ?? route.titleKey} />;
  return <Screen />;
}

/** Code-based routes built from every module manifest; switched-off modules show a notice. */
export function createAppRouter(modules: readonly UiModule[], kind: HistoryKind, initialPath = "/") {
  const rootRoute = createRootRoute({ component: ShellLayout });
  const moduleRoutes = modules.flatMap((module) =>
    module.routes.map((route) =>
      createRoute({
        getParentRoute: () => rootRoute,
        path: route.path,
        staticData: { layout: route.layout ?? "default", titleKey: route.titleKey, moduleId: module.id },
        component: () => <Guarded module={module} route={route} />,
      }),
    ),
  );
  const more = createRoute({
    getParentRoute: () => rootRoute,
    path: "/more",
    staticData: { layout: "default", titleKey: "shell.more.title" },
    component: MoreScreen,
  });
  return createRouter({
    routeTree: rootRoute.addChildren([...moduleRoutes, more]),
    history: makeHistory(kind, initialPath),
    defaultNotFoundComponent: NotFound,
    scrollRestoration: true,
  });
}
