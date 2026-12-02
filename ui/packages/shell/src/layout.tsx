import { capQuery, useCoreClient, useTransport } from "@sarbast/client-core";
import { dirOf, type MessageKey, useLocale, useT } from "@sarbast/i18n";
import type { NavItem, UiModule } from "@sarbast/sdk";
import { Button, cn, DirectionalIcon, Sheet, SheetContent, SheetTitle, SheetTrigger } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { Ellipsis, Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { useFormFactor } from "./form-factor";
import { routeInfo, sortedNav } from "./nav";
import { PrefsPanel } from "./prefs-panel";
import { usePrefs } from "./prefs";

function NavLink({ item, expanded, onNavigate }: { item: NavItem; expanded: boolean; onNavigate?: () => void }) {
  const t = useT();
  const label = t(item.labelKey as MessageKey);
  return (
    <Link
      to={item.path}
      activeOptions={{ exact: item.path === "/" }}
      onClick={onNavigate}
      title={expanded ? undefined : label}
      className={cn(
        "flex min-h-touch items-center gap-3 rounded-md px-3 text-foreground transition-colors hover:bg-muted",
        "aria-[current=page]:bg-secondary aria-[current=page]:font-semibold aria-[current=page]:text-secondary-foreground",
        !expanded && "justify-center px-0",
      )}
    >
      <DirectionalIcon icon={item.icon} mirror={item.mirrorInRtl} />
      <span className={cn(!expanded && "sr-only")}>{label}</span>
    </Link>
  );
}

function NavList({ items, expanded, onNavigate }: { items: NavItem[]; expanded: boolean; onNavigate?: () => void }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => (
        <li key={item.id}>
          <NavLink item={item} expanded={expanded} onNavigate={onNavigate} />
        </li>
      ))}
    </ul>
  );
}

const MORE_ITEM: NavItem = {
  id: "more",
  path: "/more",
  labelKey: "shell.nav.more",
  icon: Ellipsis,
  order: 1000,
  placement: "primary",
};

function BottomNav({ items }: { items: NavItem[] }) {
  const t = useT();
  const bar = items.filter((i) => i.bottomBar).slice(0, 4);
  return (
    <nav
      aria-label={t("shell.nav.label")}
      className="grid h-bottomnav shrink-0 grid-cols-5 border-t bg-card pb-[env(safe-area-inset-bottom)]"
      data-geo="bottomnav"
    >
      {[...bar, MORE_ITEM].map((item) => (
        <Link
          key={item.id}
          to={item.path}
          activeOptions={{ exact: item.path === "/" }}
          className="flex flex-col items-center justify-center gap-1 text-caption text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
        >
          <DirectionalIcon icon={item.icon} />
          <span className="max-w-full truncate px-1">{t((item.shortLabelKey ?? item.labelKey) as MessageKey)}</span>
        </Link>
      ))}
    </nav>
  );
}

function StatusStrip() {
  const t = useT();
  const transport = useTransport();
  const hello = useQuery(capQuery(useCoreClient(), "core.system.hello", {}));
  return (
    <footer
      className="flex h-statusbar shrink-0 items-center gap-4 border-t bg-card px-3 text-caption text-muted-foreground"
      data-geo="status"
    >
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn("size-2 rounded-full", transport.kind === "mock" ? "bg-warning" : "bg-profit")}
        />
        {transport.kind === "mock" ? t("shell.status.mock") : t("shell.status.live")}
      </span>
      {hello.data ? (
        <span className="ms-auto">{t("shell.status.version", { version: hello.data.server_version })}</span>
      ) : null}
    </footer>
  );
}

/** Root layout for every form factor: top bar, rail or drawer or bottom bar, content, status strip. */
export function ShellLayout({ modules }: { modules: readonly UiModule[] }) {
  const t = useT();
  const locale = useLocale();
  const formFactor = useFormFactor();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { railExpanded, toggleRail } = usePrefs();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const nav = sortedNav(modules);
  const { layout, titleKey } = routeInfo(modules, pathname);
  const appName = t("shell.app.name");
  const pageTitle = pathname === "/more" ? t("shell.more.title") : t(titleKey as MessageKey);

  useEffect(() => {
    document.title = pageTitle === appName ? appName : `${pageTitle} · ${appName}`;
  }, [pageTitle, appName]);

  const isPhone = formFactor === "compact";
  const showRail = layout === "default" && (formFactor === "expanded" || formFactor === "large");
  const showDrawer = !isPhone && !showRail;
  const expanded = formFactor === "large" && railExpanded;
  const drawerSide = dirOf(locale) === "rtl" ? "right" : "left";

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground" data-layout={layout}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        {t("shell.skip_to_content")}
      </a>
      <header className="flex h-topbar shrink-0 items-center gap-2 border-b bg-card px-2" data-geo="topbar">
        {showDrawer ? (
          <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
            <SheetTrigger render={<Button variant="ghost" size="icon" aria-label={t("shell.topbar.open_menu")} />}>
              <Menu aria-hidden />
            </SheetTrigger>
            <SheetContent side={drawerSide} closeLabel={t("kit.close")} className="p-3 pt-12">
              <SheetTitle className="sr-only">{t("shell.nav.label")}</SheetTitle>
              <nav aria-label={t("shell.nav.label")}>
                <NavList items={nav} expanded onNavigate={() => setDrawerOpen(false)} />
              </nav>
            </SheetContent>
          </Sheet>
        ) : null}
        {showRail && formFactor === "large" ? (
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleRail}
            aria-label={railExpanded ? t("shell.topbar.collapse_rail") : t("shell.topbar.expand_rail")}
            aria-expanded={railExpanded}
          >
            <DirectionalIcon icon={railExpanded ? PanelLeftClose : PanelLeftOpen} mirror />
          </Button>
        ) : null}
        <span className="flex items-baseline gap-2 px-1" data-geo="brand">
          <span className="text-h3 font-bold text-brand-text">{appName}</span>
          <span className="hidden text-small text-muted-foreground lg:inline">{t("shell.app.tagline")}</span>
        </span>
        <span className="ms-auto">
          <PrefsPanel />
        </span>
      </header>

      <div className="flex min-h-0 flex-1">
        {showRail ? (
          <nav
            aria-label={t("shell.nav.label")}
            className={cn(
              "shrink-0 overflow-y-auto border-e bg-card p-2 transition-[width]",
              expanded ? "w-rail-expanded" : "w-rail",
            )}
            data-geo="rail"
          >
            <NavList items={nav} expanded={expanded} />
          </nav>
        ) : null}
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none" data-geo="main">
          <Outlet />
        </main>
      </div>

      {isPhone ? <BottomNav items={nav} /> : <StatusStrip />}
    </div>
  );
}

/** Phone "More": every destination that is not in the bottom bar. */
export function MoreScreen({ modules }: { modules: readonly UiModule[] }) {
  const t = useT();
  const items = sortedNav(modules).filter((i) => !i.bottomBar);
  return (
    <section className="p-4">
      <h1 className="mb-4 text-h2 font-bold">{t("shell.more.title")}</h1>
      <nav aria-label={t("shell.more.title")}>
        <NavList items={items} expanded />
      </nav>
    </section>
  );
}
