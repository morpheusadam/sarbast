import { type MessageKey, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import {
  cn,
  DirectionalIcon,
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { activeMenu, type MenuEntry } from "./nav";
import { useOverlay } from "./overlays";

/** The items of one dropdown or sub-menu: destinations, and nested sub-menus that open to the side. */
function MenuItems({ entries }: { entries: readonly MenuEntry[] }) {
  const t = useT();
  const show = useOverlay((o) => o.show);
  return (
    <>
      {entries.map((entry) => {
        if (entry.kind === "branch") {
          return (
            <MenubarSub key={entry.id}>
              <MenubarSubTrigger data-testid={`topmenu-${entry.id}`}>
                <span className="min-w-0 flex-1 truncate">{t(entry.labelKey as MessageKey)}</span>
              </MenubarSubTrigger>
              <MenubarSubContent>
                <MenuItems entries={entry.children} />
              </MenubarSubContent>
            </MenubarSub>
          );
        }
        const overlay = entry.overlay;
        const body = (
          <>
            <DirectionalIcon icon={entry.icon} mirror={entry.mirrorInRtl} className="size-4 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t(entry.labelKey as MessageKey)}</span>
          </>
        );
        return overlay ? (
          <MenubarItem key={entry.id} data-testid={`topmenu-${entry.id}`} onClick={() => show(overlay)}>
            {body}
          </MenubarItem>
        ) : (
          <MenubarItem
            key={entry.id}
            data-testid={`topmenu-${entry.id}`}
            render={
              <Link
                to={entry.path}
                search={entry.search ?? {}}
                activeOptions={{ exact: entry.path === "/", includeSearch: Boolean(entry.search) }}
              />
            }
            className={cn("aria-[current=page]:font-semibold aria-[current=page]:text-foreground")}
          >
            {body}
          </MenubarItem>
        );
      })}
    </>
  );
}

/**
 * Top menu bar of a `topbar` edition profile: each top-level group is a dropdown, deeper groups open as
 * sub-menus. Arrow keys move between and inside menus, Esc closes, hovering a sub-menu opens it. It draws
 * whatever menu the active profile resolves to, so the shell holds no edition knowledge.
 */
export function TopMenuBar() {
  const t = useT();
  const registry = useModules();
  const menu = activeMenu(registry);
  if (!menu || registry.profile?.layout !== "topbar") return null;
  const groups = menu.filter((e): e is Extract<MenuEntry, { kind: "branch" }> => e.kind === "branch");
  return (
    <nav
      aria-label={t("shell.menubar.label")}
      data-testid="top-menubar"
      data-profile={registry.profile.id}
      className="flex h-11 shrink-0 items-center overflow-x-auto border-b bg-card/60 px-2 md:px-4"
    >
      <Menubar aria-label={t("shell.menubar.label")}>
        {groups.map((group) => (
          <MenubarMenu key={group.id}>
            <MenubarTrigger data-testid={`topmenu-${group.id}`}>{t(group.labelKey as MessageKey)}</MenubarTrigger>
            <MenubarContent>
              <MenuItems entries={group.children} />
            </MenubarContent>
          </MenubarMenu>
        ))}
      </Menubar>
    </nav>
  );
}
