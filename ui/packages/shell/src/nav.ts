import type { NavGroup, NavItem, UiModule } from "@sarbast/sdk";

export function sortedNav(modules: readonly UiModule[]): NavItem[] {
  return modules.flatMap((m) => m.nav).sort((a, b) => a.order - b.order);
}

const DEFAULT_GROUP: NavGroup = { id: "main", labelKey: "shell.nav.label", order: 0 };

/** Sidebar sections in order, each with its items in order. */
export function groupedNav(modules: readonly UiModule[]): { group: NavGroup; items: NavItem[] }[] {
  const map = new Map<string, { group: NavGroup; items: NavItem[] }>();
  for (const item of sortedNav(modules)) {
    const group = item.group ?? DEFAULT_GROUP;
    const entry = map.get(group.id) ?? { group, items: [] };
    entry.items.push(item);
    map.set(group.id, entry);
  }
  return [...map.values()].sort((a, b) => a.group.order - b.group.order);
}
