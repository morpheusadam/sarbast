import type { EditionProfile, MenuNode, MenuOverlay, ModuleRegistry, NavGroup, NavItem, UiModule } from "@sarbast/sdk";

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

/** A resolved destination of the active edition profile's menu. */
export interface MenuLeaf {
  id: string;
  labelKey: string;
  path: string;
  /** Search params of a route target, so two leaves on one page open different views. */
  search?: Readonly<Record<string, string>>;
  /** Other paths it lights up on. */
  also?: readonly string[];
  icon: NavItem["icon"];
  mirrorInRtl?: boolean;
  /** Set for an entry that opens a shell panel instead of navigating (`path` is then empty). */
  overlay?: MenuOverlay;
  /** The module nav item behind a route target, when there is one (bottom bar flag, order). */
  item?: NavItem;
}

/** A resolved section or sub-menu: only nodes that lead somewhere survive. */
export interface MenuBranch {
  id: string;
  labelKey: string;
  children: MenuEntry[];
}

export type MenuEntry = ({ kind: "leaf" } & MenuLeaf) | ({ kind: "branch" } & MenuBranch);

/**
 * Turns a profile's menu tree into what the shell draws, using only the given (enabled) modules.
 * A route target takes its icon from the module nav item with the same path; command and report
 * targets resolve through the modules' commands and reports. Hidden nodes, destinations no module
 * provides and sections left empty are dropped.
 */
export function resolveMenu(profile: EditionProfile, modules: readonly UiModule[]): MenuEntry[] {
  const navByPath = new Map(modules.flatMap((m) => m.nav).map((n) => [n.path, n] as const));
  const commands = new Map(modules.flatMap((m) => m.commands ?? []).map((c) => [c.id, c] as const));
  const reports = new Map(modules.flatMap((m) => m.reports ?? []).map((r) => [r.id, r] as const));
  const walk = (nodes: readonly MenuNode[]): MenuEntry[] =>
    nodes.flatMap((node): MenuEntry[] => {
      if (node.hidden) return [];
      if (node.children) {
        const children = walk(node.children);
        return children.length > 0 ? [{ kind: "branch", id: node.id, labelKey: node.labelKey, children }] : [];
      }
      const target = node.target;
      if (!target) return [];
      if (target.kind === "route") {
        const item = navByPath.get(target.path);
        const icon = node.icon ?? item?.icon;
        if (!icon) return [];
        return [
          {
            kind: "leaf",
            id: node.id,
            labelKey: node.labelKey,
            path: target.path,
            ...(target.search ? { search: target.search } : {}),
            also: node.also,
            icon,
            mirrorInRtl: item?.mirrorInRtl,
            item,
          },
        ];
      }
      if (target.kind === "overlay") {
        return node.icon
          ? [{ kind: "leaf", id: node.id, labelKey: node.labelKey, path: "", icon: node.icon, overlay: target.id }]
          : [];
      }
      if (target.kind === "command") {
        const c = commands.get(target.id);
        const icon = node.icon ?? c?.icon;
        return c && icon ? [{ kind: "leaf", id: node.id, labelKey: node.labelKey, path: c.path, icon }] : [];
      }
      const r = reports.get(target.id);
      const icon = node.icon ?? r?.icon;
      return r && icon
        ? [
            {
              kind: "leaf",
              id: node.id,
              labelKey: node.labelKey,
              path: r.path,
              ...(target.search ? { search: target.search } : {}),
              icon,
            },
          ]
        : [];
    });
  return walk(profile.menu);
}

/** Every destination of a resolved menu, depth first, in menu order. */
export function menuLeaves(entries: readonly MenuEntry[]): MenuLeaf[] {
  return entries.flatMap((e) => (e.kind === "leaf" ? [e] : menuLeaves(e.children)));
}

/**
 * Menu of the registry's active profile. A company with no (or an unknown) profile gets the general one,
 * the simple accounting menu; undefined only when no module provides a general profile (plain grouped nav).
 */
export function activeMenu(
  registry: Pick<ModuleRegistry, "profile" | "enabled"> & Partial<Pick<ModuleRegistry, "profiles">>,
): MenuEntry[] | undefined {
  const profile = registry.profile ?? registry.profiles?.find((p) => p.id === "general");
  if (!profile) return undefined;
  const menu = resolveMenu(profile, registry.enabled);
  return menu.length > 0 ? menu : undefined;
}

/** Name of the menu row a page belongs to: the row with the longest path the page starts with. */
export function menuTitle(entries: readonly MenuEntry[], pathname: string): string | undefined {
  let best: { path: string; labelKey: string } | undefined;
  for (const { path, also = [], labelKey } of menuLeaves(entries))
    for (const p of [path, ...also])
      if (p && (pathname === p || pathname.startsWith(`${p}/`)) && p.length > (best?.path.length ?? 0))
        best = { path: p, labelKey };
  return best?.labelKey;
}

/** One row of a topbar profile's rail: a destination or a divider. */
export type QuickEntry = { kind: "divider"; id: string } | ({ kind: "leaf" } & MenuLeaf);

/**
 * Rail of a `topbar` profile: Home, then the profile's quick list. A row points at a menu node by id and
 * takes its own short caption; rows whose node is not shown are dropped, and dividers never lead, trail or
 * double. Undefined for a profile that keeps the tree in the rail.
 */
export function activeQuickMenu(registry: Pick<ModuleRegistry, "profile" | "enabled">): QuickEntry[] | undefined {
  const profile = registry.profile;
  if (!profile || profile.layout !== "topbar") return undefined;
  const menu = activeMenu(registry);
  if (!menu) return undefined;
  const leaves = new Map(menuLeaves(menu).map((l) => [l.id, l] as const));
  const out: QuickEntry[] = [];
  const home = sortedNav(registry.enabled).find((i) => i.path === "/");
  if (home)
    out.push({ kind: "leaf", id: "home", labelKey: home.labelKey, path: home.path, icon: home.icon, item: home });
  (profile.quickMenu ?? []).forEach((row, i) => {
    if (row === "divider") {
      if (out.length > 0 && out[out.length - 1]!.kind !== "divider")
        out.push({ kind: "divider", id: `quick-divider-${i}` });
      return;
    }
    const leaf = leaves.get(row.node);
    if (leaf) out.push({ ...leaf, kind: "leaf", id: `quick-${row.node}`, labelKey: row.labelKey });
  });
  while (out.length > 0 && out[out.length - 1]!.kind === "divider") out.pop();
  return out.length > 0 ? out : undefined;
}

/** Phone bottom bar: the nav items flagged for it that the active profile also shows. */
export function barNav(registry: Pick<ModuleRegistry, "profile" | "enabled">): NavItem[] {
  const menu = activeMenu(registry);
  const all = sortedNav(registry.enabled).filter((i) => i.bottomBar);
  if (!menu) return all;
  const shown = new Set(menuLeaves(menu).map((l) => l.path));
  return all.filter((i) => shown.has(i.path));
}
