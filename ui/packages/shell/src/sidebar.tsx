import { capQuery, setLocked, staffReach, staffRole, useCoreClient, useTransport } from "@sarbast/client-core";
import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { type MenuOverlay, type NavItem, useModules } from "@sarbast/sdk";
import {
  Avatar,
  AvatarFallback,
  cn,
  DirectionalIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@sarbast/ui-kit";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Building2, ChevronDown, ChevronsUpDown, Keyboard, Lock, LogOut, Settings, UserRound } from "lucide-react";
import { CompanyMark } from "./brand";
import {
  activeMenu,
  activeQuickMenu,
  groupedNav,
  type MenuEntry,
  type MenuLeaf,
  menuLeaves,
  type QuickEntry,
} from "./nav";
import { usePrefs } from "./prefs";
import { SHORTCUTS, useOverlay } from "./overlays";

/** Open inbox items, shown as a badge on the Inbox destination. */
export function useInboxCount(): number {
  const client = useCoreClient();
  // a seller or a storekeeper has no inbox: ask who is signed in before asking for it
  const roles = useQuery(capQuery(client, "core.session.me", {}));
  const inbox = useQuery({
    ...capQuery(client, "core.inbox.list", {}),
    enabled: !roles.isPending && !staffReach(roles.data?.roles ?? []),
  });
  return inbox.data?.filter((i) => i.status === "open").length ?? 0;
}

function NavLink({
  item,
  expanded,
  badge,
  exact = false,
  onNavigate,
}: {
  item: Pick<NavItem, "path" | "labelKey" | "icon" | "mirrorInRtl"> & {
    overlay?: MenuOverlay;
    also?: readonly string[];
  };
  expanded: boolean;
  badge: number;
  /** Light up only on this exact path (another entry of the same list lives under it). */
  exact?: boolean;
  onNavigate?: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const label = t(item.labelKey as MessageKey);
  const show = useOverlay((o) => o.show);
  const alsoHere = useLocation({
    select: (l) => item.also?.some((p) => l.pathname === p || l.pathname.startsWith(`${p}/`)) ?? false,
  });
  const className = cn(
    "group/nav relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-start text-small text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
    "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
    "aria-[current=page]:bg-primary aria-[current=page]:font-semibold aria-[current=page]:text-primary-foreground aria-[current=page]:shadow-sm",
    !expanded && "justify-center px-0",
  );
  const content = (
    <>
      <DirectionalIcon icon={item.icon} mirror={item.mirrorInRtl} className="size-[1.125rem] shrink-0" />
      {expanded ? <span className="min-w-0 flex-1 truncate">{label}</span> : null}
      {badge > 0 ? (
        <span
          className={cn(
            "flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-caption font-semibold text-brand-foreground tabular-nums",
            !expanded && "absolute -end-0.5 -top-0.5 h-4 min-w-4 px-1 text-[10px]",
          )}
        >
          {fmt.number(badge)}
        </span>
      ) : null}
    </>
  );
  const overlay = item.overlay;
  const link = overlay ? (
    <button
      type="button"
      onClick={() => {
        show(overlay);
        onNavigate?.();
      }}
      aria-label={expanded ? undefined : label}
      className={cn(className, "w-full")}
    >
      {content}
    </button>
  ) : (
    <Link
      to={item.path}
      activeOptions={{ exact: exact || item.path === "/" }}
      onClick={onNavigate}
      aria-label={expanded ? undefined : label}
      aria-current={alsoHere ? "page" : undefined}
      className={className}
    >
      {content}
    </Link>
  );
  if (expanded) return link;
  return (
    <Tooltip>
      <TooltipTrigger render={link} />
      <TooltipContent side="inline-end">{label}</TooltipContent>
    </Tooltip>
  );
}

/** One level of the active profile's menu: destinations, and nested sections that fold open and shut. */
function MenuTree({
  entries,
  leaves,
  depth,
  expanded,
  inbox,
  onNavigate,
}: {
  entries: readonly MenuEntry[];
  /** Every destination of the whole menu: a link is exact when another one lies under it. */
  leaves: readonly MenuLeaf[];
  depth: number;
  expanded: boolean;
  inbox: number;
  onNavigate?: () => void;
}) {
  const t = useT();
  const closed = usePrefs((s) => s.closedGroups);
  const toggle = usePrefs((s) => s.toggleGroup);
  return (
    <ul className={cn("flex flex-col gap-0.5", depth > 1 && expanded && "ms-3 border-s ps-1")}>
      {entries.map((entry) => {
        if (entry.kind === "leaf") {
          const leaf: MenuLeaf = entry;
          return (
            <li key={leaf.id}>
              <NavLink
                item={leaf}
                expanded={expanded}
                badge={leaf.path === "/inbox" ? inbox : 0}
                exact={leaves.some((o) => o.path.startsWith(`${leaf.path}/`))}
                onNavigate={onNavigate}
              />
            </li>
          );
        }
        const shut = expanded && closed.includes(entry.id);
        return (
          <li key={entry.id} data-testid={`menu-${entry.id}`}>
            <div role="group" aria-label={t(entry.labelKey as MessageKey)}>
              {expanded ? (
                <button
                  type="button"
                  onClick={() => toggle(entry.id)}
                  aria-expanded={!shut}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-start text-caption font-semibold text-muted-foreground/80 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                    depth === 0 && "mt-3",
                  )}
                >
                  <span className="truncate">{t(entry.labelKey as MessageKey)}</span>
                  <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", shut && "rotate-180")} />
                </button>
              ) : (
                <span aria-hidden className="mx-auto my-1 block h-px w-6 bg-border" />
              )}
              {/* The icon rail has no headers, so it always shows everything. */}
              <div hidden={shut}>
                <MenuTree
                  entries={entry.children}
                  leaves={leaves}
                  depth={depth + 1}
                  expanded={expanded}
                  inbox={inbox}
                  onNavigate={onNavigate}
                />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The short rail list of a `topbar` profile: Home and the profile's quick destinations. */
function QuickList({
  entries,
  expanded,
  inbox,
  onNavigate,
}: {
  entries: readonly QuickEntry[];
  expanded: boolean;
  inbox: number;
  onNavigate?: () => void;
}) {
  return (
    <ul className="flex flex-col gap-0.5">
      {entries.map((entry) =>
        entry.kind === "divider" ? (
          <li
            key={entry.id}
            role="separator"
            aria-hidden
            className={cn("my-1.5 h-px bg-border", expanded ? "mx-2.5" : "mx-auto w-6")}
          />
        ) : (
          <li key={entry.id}>
            <NavLink
              item={entry}
              expanded={expanded}
              badge={entry.path === "/inbox" ? inbox : 0}
              exact={entries.some((o) => o.kind !== "divider" && o.path.startsWith(`${entry.path}/`))}
              onNavigate={onNavigate}
            />
          </li>
        ),
      )}
    </ul>
  );
}

/**
 * Navigation of the active edition profile (nested), or the grouped module nav when no profile applies.
 * With `rail`, a profile that draws its tree as a top menu bar shows only its short quick list here.
 */
export function NavSections({
  expanded,
  onNavigate,
  rail = false,
}: {
  expanded: boolean;
  onNavigate?: () => void;
  rail?: boolean;
}) {
  const registry = useModules();
  const inbox = useInboxCount();
  const menu = activeMenu(registry);
  const quick = rail ? activeQuickMenu(registry) : undefined;
  if (quick) {
    return (
      <nav data-testid="quick-menu" data-profile={registry.profile?.id}>
        <QuickList entries={quick} expanded={expanded} inbox={inbox} onNavigate={onNavigate} />
      </nav>
    );
  }
  if (menu) {
    return (
      <nav data-testid="profile-menu" data-profile={registry.profile?.id ?? "general"}>
        <MenuTree
          entries={menu}
          leaves={menuLeaves(menu)}
          depth={0}
          expanded={expanded}
          inbox={inbox}
          onNavigate={onNavigate}
        />
      </nav>
    );
  }
  return <GroupedSections expanded={expanded} onNavigate={onNavigate} />;
}

/** Grouped navigation of the switched-on modules. */
function GroupedSections({ expanded, onNavigate }: { expanded: boolean; onNavigate?: () => void }) {
  const t = useT();
  const registry = useModules();
  const inbox = useInboxCount();
  const sections = groupedNav(registry.enabled);
  const closed = usePrefs((s) => s.closedGroups);
  const toggle = usePrefs((s) => s.toggleGroup);
  return (
    <div className="flex flex-col gap-4">
      {sections.map(({ group, items }) => (
        <div key={group.id} className="flex flex-col gap-0.5" role="group" aria-label={t(group.labelKey as MessageKey)}>
          {expanded ? (
            <button
              type="button"
              onClick={() => toggle(group.id)}
              aria-expanded={!closed.includes(group.id)}
              className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1 text-caption font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="truncate">{t(group.labelKey as MessageKey)}</span>
              <ChevronDown
                aria-hidden
                className={cn("size-3.5 transition-transform", closed.includes(group.id) && "rotate-180")}
              />
            </button>
          ) : (
            <span aria-hidden className="mx-auto mb-1 h-px w-6 bg-border first:hidden" />
          )}
          {/* The icon rail has no headers, so it always shows everything. */}
          <ul className="flex flex-col gap-0.5" hidden={expanded && closed.includes(group.id)}>
            {items.map((item) => (
              <li key={item.id}>
                <NavLink
                  item={item}
                  expanded={expanded}
                  badge={item.path === "/inbox" ? inbox : 0}
                  onNavigate={onNavigate}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function BrandBlock({ expanded }: { expanded: boolean }) {
  const t = useT();
  const shop = useModules().profile?.id === "inventory";
  const hello = useQuery(capQuery(useCoreClient(), "core.system.hello", {}));
  return (
    <Link
      to="/"
      className={cn(
        "flex items-center gap-2.5 rounded-lg p-1 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        !expanded && "justify-center",
      )}
      aria-label={expanded ? undefined : t("shell.app.name")}
      data-geo="brand"
    >
      <CompanyMark />
      {expanded ? (
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="text-body font-bold text-foreground">{t("shell.app.name")}</span>
          <span className="truncate text-caption text-muted-foreground">
            {hello.data?.company_name ?? t(shop ? "core.shop.tagline" : "shell.app.tagline")}
          </span>
        </span>
      ) : null}
    </Link>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("");
}

/** Profile, settings, lock and sign-out menu at the foot of the sidebar. */
export function UserMenu({ expanded }: { expanded: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const show = useOverlay((s) => s.show);
  const client = useCoreClient();
  // Sales & Inventory shows who is signed in; the other editions show the desk's name and "owner"
  const shop = useModules().profile?.id === "inventory";
  const session = useQuery({ ...capQuery(client, "core.session.me", {}), enabled: shop });
  const me = shop ? session.data : undefined;
  // the desk adds up the whole books: the shop asks it only when the session has no name to show
  const desk = useQuery({
    ...capQuery(client, "core.home.desk", {}),
    enabled: !shop || (!session.isPending && !me?.display_name),
  });
  const transport = useTransport();
  const lock = () => {
    setLocked(true);
    void navigate({ to: "/lock" });
  };
  // a real backend ends the session and the sign-in page comes back; a demo only locks
  const signOut = useMutation({
    mutationFn: () => client.call("core.session.logout", {}),
    onSettled: (result) => {
      setLocked(false);
      if (result?.ok && transport.kind !== "mock") window.location.assign("/");
      else lock();
    },
  });
  const name = me?.display_name || desk.data?.user_name || "";
  const role = staffRole(me?.roles ?? ["owner"]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex w-full items-center gap-2.5 rounded-lg p-1.5 text-start transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          !expanded && "justify-center",
        )}
        aria-label={expanded ? undefined : t("shell.user.menu")}
        data-testid="user-menu"
      >
        <Avatar className="size-8">
          <AvatarFallback>{initials(name)}</AvatarFallback>
        </Avatar>
        {expanded ? (
          <>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-small font-semibold">{name}</span>
              <span className="truncate text-caption text-muted-foreground">{t(`shell.user.role_${role}`)}</span>
            </span>
            <ChevronsUpDown aria-hidden className="size-4 text-muted-foreground" />
            <span className="sr-only">{t("shell.user.menu")}</span>
          </>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{name}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => void navigate({ to: "/settings/$section", params: { section: shop ? "account" : "users" } })}
          >
            <UserRound aria-hidden />
            {t("shell.user.profile")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => void navigate({ to: "/settings" })}>
            <Settings aria-hidden />
            {t("shell.nav.settings")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => show("help")}>
            <Keyboard aria-hidden />
            {t("shell.user.shortcuts")}
            <DropdownMenuShortcut>{SHORTCUTS.help}</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void navigate({ to: "/settings/$section", params: { section: "companies" } })}>
          <Building2 aria-hidden />
          {t("shell.user.companies")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={lock}>
          <Lock aria-hidden />
          {t("shell.user.lock")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => signOut.mutate()}>
          <LogOut aria-hidden />
          {t("shell.user.sign_out")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
