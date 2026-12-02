import type { NavItem, RouteLayout, UiModule } from "@sarbast/sdk";

export function sortedNav(modules: readonly UiModule[]): NavItem[] {
  return modules.flatMap((m) => m.nav).sort((a, b) => a.order - b.order);
}

export function routeInfo(modules: readonly UiModule[], pathname: string): { layout: RouteLayout; titleKey: string } {
  const route = modules.flatMap((m) => m.routes).find((r) => r.path === pathname);
  return { layout: route?.layout ?? "default", titleKey: route?.titleKey ?? "shell.app.name" };
}
