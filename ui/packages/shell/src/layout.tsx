import { capQuery, useCoreClient, useTransport } from "@sarbast/client-core";
import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { type NavItem, useModules } from "@sarbast/sdk";
import { cn, DirectionalIcon, isTypingTarget, Kbd, matchKey } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatches } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { useEffect } from "react";
import { AssistantSheet } from "./assistant";
import { useFormFactor } from "./form-factor";
import { Header, type NavMode } from "./header";
import { HelpSheet } from "./help";
import { sortedNav } from "./nav";
import { SHORTCUTS, useOverlay } from "./overlays";
import { CommandPalette } from "./palette";
import { usePrefs } from "./prefs";
import { BrandBlock, NavSections, UserMenu } from "./sidebar";
import { UpdateBanner } from "./update";

const MORE_ITEM: NavItem = {
  id: "more",
  path: "/more",
  labelKey: "shell.nav.more",
  icon: Ellipsis,
  order: 1000,
  placement: "primary",
};

function BottomNav() {
  const t = useT();
  const registry = useModules();
  const bar = sortedNav(registry.enabled)
    .filter((i) => i.bottomBar)
    .slice(0, 4);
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
          className="flex min-h-touch flex-col items-center justify-center gap-1 text-caption text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-brand-text"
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
  const fmt = useFormat();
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
      {hello.data ? <span>{t("shell.status.business_date", { date: fmt.date(hello.data.business_date) })}</span> : null}
      <span className="ms-auto hidden items-center gap-1.5 lg:flex">
        <Kbd>{SHORTCUTS.help}</Kbd>
        {t("shell.status.help_hint")}
      </span>
      {hello.data ? <span>{t("shell.status.version", { version: hello.data.server_version })}</span> : null}
    </footer>
  );
}

/** Global shortcuts: Ctrl+K palette, Ctrl+J assistant, F1 help (not on the counter, which owns the F-keys). */
function useGlobalKeys(layout: string) {
  const show = useOverlay((s) => s.show);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchKey(e, "palette")) {
        e.preventDefault();
        show("palette");
      } else if (matchKey(e, "assistant")) {
        e.preventDefault();
        show("assistant");
      } else if (
        (matchKey(e, "help") || (matchKey(e, "shortcuts") && !isTypingTarget(e.target))) &&
        layout !== "counter"
      ) {
        e.preventDefault();
        show("help");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show, layout]);
}

function SkipLink() {
  const t = useT();
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
    >
      {t("shell.skip_to_content")}
    </a>
  );
}

/**
 * Root layout. `default`: sidebar (start side) + header + content + status strip;
 * `counter`: header + content, no sidebar; `bare`: the screen alone.
 */
export function ShellLayout() {
  const t = useT();
  const formFactor = useFormFactor();
  const railExpanded = usePrefs((s) => s.railExpanded);
  const matches = useMatches();
  const leaf = matches[matches.length - 1];
  const layout = leaf?.staticData.layout ?? "default";
  const titleKey = leaf?.staticData.titleKey ?? "shell.not_found.title";
  const appName = t("shell.app.name");
  const pageTitle = t(titleKey as MessageKey);

  useEffect(() => {
    document.title = pageTitle === appName ? appName : `${pageTitle} - ${appName}`;
  }, [pageTitle, appName]);
  useGlobalKeys(layout);

  const overlays = (
    <>
      <CommandPalette />
      <AssistantSheet />
      <HelpSheet />
    </>
  );

  if (layout === "bare") {
    return (
      <div className="min-h-dvh bg-background text-foreground" data-layout="bare">
        <main id="main" className="min-h-dvh" data-geo="main">
          <Outlet />
        </main>
      </div>
    );
  }

  const isPhone = formFactor === "compact";
  const showRail = layout === "default" && (formFactor === "expanded" || formFactor === "large");
  const expanded = formFactor === "large" && railExpanded;
  const navMode: NavMode = showRail ? "rail" : !isPhone && layout === "default" ? "drawer" : "none";

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground" data-layout={layout}>
      <SkipLink />
      {showRail ? (
        <aside
          className={cn(
            "flex shrink-0 flex-col gap-3 border-e bg-card p-3 transition-[width] duration-200 motion-reduce:transition-none",
            expanded ? "w-rail-expanded" : "w-rail px-2",
          )}
          data-geo="rail"
        >
          <BrandBlock expanded={expanded} />
          <nav aria-label={t("shell.nav.label")} className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
            <NavSections expanded={expanded} />
          </nav>
          <UserMenu expanded={expanded} />
        </aside>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <Header title={pageTitle} navMode={navMode} compact={isPhone} />
        <UpdateBanner />
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none" data-geo="main">
          <Outlet />
        </main>
        {isPhone && layout === "default" ? <BottomNav /> : null}
        {isPhone ? null : <StatusStrip />}
      </div>
      {overlays}
    </div>
  );
}

/** Phone "More": every destination that is not in the bottom bar, grouped. */
export function MoreScreen() {
  const t = useT();
  return (
    <section className="p-4">
      <h1 className="mb-4 text-h2 font-bold">{t("shell.more.title")}</h1>
      <nav aria-label={t("shell.more.title")}>
        <NavSections expanded />
      </nav>
    </section>
  );
}
