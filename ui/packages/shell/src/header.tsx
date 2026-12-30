import { dirOf, type Locale, type MessageKey, setAppLocale, useFormat, useLocale, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import {
  Button,
  DirectionalIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Kbd,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@sarbast/ui-kit";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Bell,
  Calculator,
  Languages,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import { useState } from "react";
import { CompanyMark } from "./brand";
import { SHORTCUTS, useOverlay } from "./overlays";
import { PrefsPanel } from "./prefs-panel";
import { usePrefs } from "./prefs";
import { BrandBlock, NavSections, useInboxCount, UserMenu } from "./sidebar";

function LanguageMenu() {
  const t = useT();
  const locale = useLocale();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={t("shell.prefs.language")} />}>
        <Languages aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("shell.prefs.language")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={locale} onValueChange={(v: Locale) => setAppLocale(v)}>
            <DropdownMenuRadioItem value="fa" lang="fa">
              {t("shell.lang.fa")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="en" lang="en">
              {t("shell.lang.en")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="ckb" lang="ckb">
              {t("shell.lang.ckb")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="ar" lang="ar">
              {t("shell.lang.ar")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="tr" lang="tr">
              {t("shell.lang.tr")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="fr" lang="fr">
              {t("shell.lang.fr")}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThemeToggle({ always }: { always?: boolean }) {
  const t = useT();
  const theme = usePrefs((s) => s.theme);
  const setTheme = usePrefs((s) => s.setTheme);
  const dark = theme === "dark";
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={dark ? t("shell.topbar.theme_light") : t("shell.topbar.theme_dark")}
      className={always ? undefined : "max-md:group-has-[[data-testid=year-switch]]/top:hidden"}
      data-testid="theme-toggle"
    >
      {dark ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </Button>
  );
}

function InboxBell() {
  const t = useT();
  const fmt = useFormat();
  const count = useInboxCount();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="relative"
      render={<Link to="/inbox" />}
      aria-label={count > 0 ? t("shell.topbar.inbox_count", { count }) : t("shell.nav.inbox")}
    >
      <Bell aria-hidden />
      {count > 0 ? (
        <span className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-brand-foreground tabular-nums">
          {fmt.number(count)}
        </span>
      ) : null}
    </Button>
  );
}

/** Navigation drawer for tablets (sidebar as a sheet at the start side). */
function NavDrawer() {
  const t = useT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="ghost" size="icon" aria-label={t("shell.topbar.open_menu")} />}>
        <Menu aria-hidden />
      </SheetTrigger>
      <SheetContent
        side={dirOf(locale) === "rtl" ? "right" : "left"}
        closeLabel={t("kit.close")}
        dir={dirOf(locale)}
        className="w-72 gap-3 overflow-y-auto p-3"
      >
        <SheetTitle className="sr-only">{t("shell.nav.label")}</SheetTitle>
        <BrandBlock expanded />
        <nav aria-label={t("shell.nav.label")} className="flex-1">
          <NavSections expanded onNavigate={() => setOpen(false)} />
        </nav>
        <UserMenu expanded />
      </SheetContent>
    </Sheet>
  );
}

export type NavMode = "rail" | "drawer" | "none";

/** "+": the quick-create commands of the switched-on modules. */
function QuickCreate() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const registry = useModules();
  const entries = registry.enabled.flatMap((m) => m.commands ?? []).filter((c) => c.quick);
  if (entries.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label={t("shell.topbar.quick_create")} />}
        data-testid="quick-create"
      >
        <Plus aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" dir={dirOf(locale)} className="min-w-52">
        {entries.map(({ id, icon: Icon, labelKey, path }) => (
          <DropdownMenuItem key={id} onClick={() => void navigate({ href: path })}>
            <Icon className="size-4" />
            {t(labelKey as MessageKey)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Top bar of the content column. */
export function Header({ title, navMode, compact }: { title: string; navMode: NavMode; compact: boolean }) {
  const t = useT();
  const show = useOverlay((s) => s.show);
  const railExpanded = usePrefs((s) => s.railExpanded);
  const toggleRail = usePrefs((s) => s.toggleRail);
  const modules = useModules();
  const plain = modules.profile?.plainTopbar?.() === true;
  return (
    <header
      // on a phone a module's year switch takes the room of the brand mark and the theme button (the
      // theme is also in the display settings), so the page title stays readable
      className="group/top flex h-topbar shrink-0 items-center gap-1 border-b bg-background/95 px-2 md:gap-2 md:px-4"
      data-geo="topbar"
    >
      {navMode === "drawer" ? <NavDrawer /> : null}
      {navMode === "rail" ? (
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleRail}
          aria-label={railExpanded ? t("shell.topbar.collapse_rail") : t("shell.topbar.expand_rail")}
          aria-expanded={railExpanded}
        >
          <DirectionalIcon icon={railExpanded ? PanelLeftClose : PanelLeftOpen} mirror className="size-4" />
        </Button>
      ) : null}
      {navMode !== "rail" ? (
        <Link
          to="/"
          className="flex items-center gap-2 rounded-lg max-md:group-has-[[data-testid=year-switch]]/top:hidden"
          aria-label={t("shell.app.name")}
          data-geo="brand"
        >
          <CompanyMark className="size-7" />
        </Link>
      ) : null}
      <span className="min-w-0 truncate px-1 text-body font-semibold">{title}</span>

      <div className="ms-auto flex items-center gap-0.5 md:gap-1">
        {modules.all.map((m) => (m.headerSlot ? <m.headerSlot key={m.id} /> : null))}
        <Button
          variant="outline"
          className="relative hidden h-8 w-64 justify-start gap-2 text-muted-foreground lg:inline-flex"
          onClick={() => show("palette")}
          data-testid="palette-open"
          data-hint={SHORTCUTS.palette}
        >
          <Search aria-hidden />
          <span className="min-w-0 flex-1 truncate text-start">{t("shell.palette.placeholder")}</span>
          <Kbd className="shrink-0">{SHORTCUTS.palette}</Kbd>
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          onClick={() => show("palette")}
          aria-label={t("shell.palette.open")}
        >
          <Search aria-hidden />
        </Button>
        {compact || plain ? null : (
          <Button
            variant="ghost"
            size="icon"
            className="relative"
            data-hint={SHORTCUTS.assistant}
            onClick={() => show("assistant")}
            aria-label={t("shell.assistant.open")}
          >
            <Sparkles aria-hidden />
          </Button>
        )}
        {compact || plain ? null : (
          <Button
            variant="ghost"
            size="icon"
            data-hint={SHORTCUTS.calculator}
            onClick={() => show("calculator")}
            aria-label={t("shell.calc.open")}
            data-testid="calculator-open"
          >
            <Calculator aria-hidden />
          </Button>
        )}
        <InboxBell />
        {compact || plain ? null : <LanguageMenu />}
        {/* with no display settings in the bar, this is the only way to the theme on a phone */}
        <ThemeToggle always={plain} />
        {plain ? null : <PrefsPanel />}
        {plain ? null : <QuickCreate />}
      </div>
    </header>
  );
}
