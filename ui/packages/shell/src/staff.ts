import type { MenuNode, UiModule } from "@sarbast/sdk";
import { staffReach } from "@sarbast/client-core";
import { create } from "zustand";

/** The signed-in person's roles, as the backend last said, and whether Sales & Inventory keeps cost
 *  from them. */
export const useStaffRoles = create<{ roles: string[]; costHidden: boolean }>(() => ({ roles: [], costHidden: false }));

/** Without the reports the server refuses to whoever may not see cost: hub, search and menu alike. */
export function costModules(modules: readonly UiModule[], costHidden: boolean): readonly UiModule[] {
  if (!costHidden) return modules;
  return modules.map((m) => ({ ...m, reports: m.reports?.filter((r) => r.id !== "stock_valuation") }));
}

/** The modules as a seller or a storekeeper sees them: their screens and commands only. */
export function staffModules(modules: readonly UiModule[], roles: readonly string[]): readonly UiModule[] {
  const reach = staffReach(roles);
  if (!reach) return modules;
  return modules.map((m) => ({
    ...m,
    nav: m.nav.filter((i) => reach.paths.has(i.path)),
    commands: m.commands?.filter((c) => reach.commands.has(c.id)),
    reports: [],
  }));
}

/** Menu entries with their own icon do not depend on a nav item, so they are trimmed here. */
export function staffMenu(menu: readonly MenuNode[], roles: readonly string[]): MenuNode[] {
  const reach = staffReach(roles);
  if (!reach) return [...menu];
  return menu.flatMap((node): MenuNode[] => {
    if (node.children) return [{ ...node, children: staffMenu(node.children, roles) }];
    if (node.target?.kind === "route" && !reach.paths.has(node.target.path)) return [];
    return [node];
  });
}
