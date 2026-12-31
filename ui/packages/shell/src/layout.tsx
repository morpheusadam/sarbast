import { OfflineBanner } from "./offline";
import { capQuery, isLocked, useCoreClient, useTransport } from "@sarbast/client-core";
import { baseUnit, type MessageKey, setBaseUnit, useT } from "@sarbast/i18n";
import { type NavItem, useModules } from "@sarbast/sdk";
import { cn, DirectionalIcon, isTypingTarget, Kbd, matchKey } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatches, useNavigate, useRouter } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { useEffect } from "react";
import { AboutDialog } from "./about";
import { AssistantSheet } from "./assistant";
import { CalculatorSheet } from "./calculator";
import { ReferencePane } from "./reference-pane";
import { useCompanyColumnSets } from "./column-sets";
import { useStaffRoles } from "./staff";
import { DraftTabs } from "./draft-tabs";
import { useDrafts } from "./drafts";
import { useFormFactor } from "./form-factor";
import { Header, type NavMode } from "./header";
import { HelpSheet } from "./help";
import { activeMenu, barNav, menuTitle } from "./nav";
import { SHORTCUTS, useOverlay } from "./overlays";
import { CommandPalette } from "./palette";
import { useCompanyIcon } from "./company-icon";
import { usePrefs } from "./prefs";
import { BrandBlock, NavSections, UserMenu } from "./sidebar";
import { TopMenuBar } from "./topmenu";
import { DesktopUpdateCard, UpdateBanner, UpdateDialog } from "./update";
import { WhatsNewDialog, WhatsNewToast } from "./whats-new";
import { WorkingDateButton } from "./working-date";

/** The About, What's new and Update dialogs opened from the Help menu through the overlay store. */
function MenuDialogs() {
  const open = useOverlay((s) => s.open);
  const hide = useOverlay((s) => s.close);
  const close = (o: boolean) => {
    if (!o) hide();
  };
  return (
    <>
      <AboutDialog open={open === "about"} onOpenChange={close} />
      <WhatsNewDialog open={open === "whats-new"} onOpenChange={close} />
      <UpdateDialog open={open === "update"} onOpenChange={close} />
    </>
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

function BottomNav() {
  const t = useT();
  const registry = useModules();
  const bar = barNav(registry).slice(0, 4);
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

/** The workspace's edition profile wins over what this device remembered. */
function useWorkspaceModules() {
  const hello = useQuery(capQuery(useCoreClient(), "core.system.hello", {}));
  const setProfile = usePrefs((s) => s.setEditionProfile);
  const remembered = usePrefs((s) => s.editionProfile);
  const me = useQuery(capQuery(useCoreClient(), "core.session.me", {}));
  const roles = me.data?.roles;
  useEffect(() => {
    if (roles) useStaffRoles.setState({ roles });
  }, [roles]);
  const costHidden = hello.data?.edition_profile === "inventory" && hello.data.sees_cost === false;
  useEffect(() => useStaffRoles.setState({ costHidden }), [costHidden]);
  const gold = hello.data?.gold_enabled;
  const profile = hello.data?.edition_profile ?? (gold === undefined ? undefined : gold ? "gold" : "general");
  useEffect(() => {
    if (profile !== undefined) setProfile(profile);
  }, [profile, setProfile]);
  useCompanyIcon(profile === "inventory");
  // until the edition is known no screen may open: a shop would start with the gold home and its price feeds
  const editionUnknown = profile === undefined ? !remembered && hello.isLoading : profile !== remembered;
  return me.isLoading || editionUnknown;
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
      {hello.data ? <WorkingDateButton businessDate={hello.data.business_date} /> : null}
      <span className="ms-auto hidden items-center gap-1.5 lg:flex">
        <Kbd>{SHORTCUTS.help}</Kbd>
        {t("shell.status.help_hint")}
      </span>
      {hello.data ? <span>{t("shell.status.version", { version: hello.data.server_version })}</span> : null}
    </footer>
  );
}

/**
 * Global shortcuts: Ctrl+K palette, Ctrl+J assistant, F4 calculator, F1 shortcut sheet, Alt+N new record,
 * Alt+1..8 open drafts, Esc back, and key hints while Alt is held. Screens never redefine these.
 */
function useGlobalKeys(layout: string, create: string | undefined) {
  const show = useOverlay((s) => s.show);
  const navigate = useNavigate();
  const router = useRouter();
  useEffect(() => {
    const root = document.documentElement;
    const hints = (on: boolean) => root.toggleAttribute("data-alt", on);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Alt") hints(true);
      const digit = e.altKey && !e.ctrlKey && !e.metaKey ? /^Digit([1-8])$/.exec(e.code)?.[1] : undefined;
      const tab = digit ? useDrafts.getState().tabs[Number(digit) - 1] : undefined;
      if (tab && layout === "default") {
        e.preventDefault();
        void navigate({ href: tab.path });
      } else if (matchKey(e, "newRecord") && create) {
        e.preventDefault();
        void navigate({ href: create });
      } else if (matchKey(e, "palette")) {
        e.preventDefault();
        show("palette");
      } else if (matchKey(e, "assistant")) {
        e.preventDefault();
        show("assistant");
      } else if (matchKey(e, "calculator")) {
        e.preventDefault();
        show("calculator");
      } else if (matchKey(e, "referencePane")) {
        e.preventDefault();
        show("reference");
      } else if (matchKey(e, "help") || (matchKey(e, "shortcuts") && !isTypingTarget(e.target))) {
        e.preventDefault();
        show("help");
      }
    };
    // Capture phase: an open dialog or menu is still in the DOM here, so Esc only closes it.
    const onEscape = (e: KeyboardEvent) => {
      if (!matchKey(e, "close") || layout !== "default" || isTypingTarget(e.target)) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')) return;
      if (router.state.location.pathname !== "/" && router.history.canGoBack()) router.history.back();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== "Alt") return;
      e.preventDefault();
      hints(false);
    };
    const onBlur = () => hints(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      hints(false);
    };
  }, [show, layout, create, navigate, router]);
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
  const currencies = useQuery(capQuery(useCoreClient(), "core.currency.list", {}));
  const base = (currencies.data ?? []).find((c) => c.base)?.code;
  if (base) setBaseUnit(base);
  // a screen asks only for what the person's job may, so it waits to be told the job and the edition
  const jobUnknown = useWorkspaceModules();
  const modules = useModules();
  const t = useT();
  const formFactor = useFormFactor();
  const railExpanded = usePrefs((s) => s.railExpanded);
  const backgroundImage = usePrefs((s) => s.backgroundImage);
  const matches = useMatches();
  const leaf = matches[matches.length - 1];
  const layout = leaf?.staticData.layout ?? "default";
  // the simple pages are headed like their menu row
  const menuKey =
    leaf?.staticData.titleKey && modules.profile?.plainTopbar?.()
      ? menuTitle(activeMenu(modules) ?? [], leaf.pathname)
      : undefined;
  const titleKey = menuKey ?? leaf?.staticData.titleKey ?? "shell.not_found.title";
  const appName = t("shell.app.name");
  const pageTitle = t(titleKey as MessageKey);

  useEffect(() => {
    document.title = pageTitle === appName ? appName : `${pageTitle} - ${appName}`;
  }, [pageTitle, appName]);
  useGlobalKeys(layout, leaf?.staticData.create);
  // a locked screen stays locked: the back button and the address bar lead back to it
  const navigate = useNavigate();
  const path = leaf?.pathname;
  useEffect(() => {
    if (path !== "/lock" && isLocked()) void navigate({ to: "/lock", replace: true });
  }, [path, navigate]);
  useCompanyColumnSets(layout !== "bare");

  const overlays = (
    <>
      <CommandPalette />
      <AssistantSheet />
      {modules.all.map((m) => (m.overlay ? <m.overlay key={m.id} /> : null))}
      <HelpSheet />
      <CalculatorSheet />
      <ReferencePane />
      <WhatsNewToast />
      <DesktopUpdateCard />
      <MenuDialogs />
    </>
  );

  if (layout === "bare") {
    return (
      <div className="min-h-dvh bg-background text-foreground" data-layout="bare">
        <main id="main" className="min-h-dvh" data-geo="main">
          <Outlet key={baseUnit()} />
        </main>
      </div>
    );
  }

  const isPhone = formFactor === "compact";
  // The counter keeps the navigation too (collapsed rail), so the sidebar never vanishes on its own (exam 52).
  const hasNav = layout === "default" || layout === "counter";
  const showRail = hasNav && (formFactor === "expanded" || formFactor === "large");
  const expanded = layout === "default" && formFactor === "large" && railExpanded;
  const navMode: NavMode = showRail ? "rail" : !isPhone && hasNav ? "drawer" : "none";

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
            <NavSections expanded={expanded} rail />
          </nav>
          <UserMenu expanded={expanded} />
        </aside>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <Header title={pageTitle} navMode={navMode} compact={isPhone} />
        {showRail ? <TopMenuBar /> : null}
        <OfflineBanner />
        <UpdateBanner />
        {modules.all.map((m) => (m.bannerSlot ? <m.bannerSlot key={m.id} /> : null))}
        {showRail ? <DraftTabs /> : null}
        <main
          id="main"
          tabIndex={-1}
          className="relative min-h-0 flex-1 overflow-auto bg-cover bg-center outline-none"
          data-geo="main"
          style={backgroundImage ? { backgroundImage: `url("${backgroundImage}")` } : undefined}
        >
          {jobUnknown ? null : <Outlet key={baseUnit()} />}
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
