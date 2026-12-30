import { type MessageKey, setAppLocale, useLocale, useT } from "@sarbast/i18n";
import { capQuery, staffReach, useCoreClient } from "@sarbast/client-core";
import { type IconComponent, useModules } from "@sarbast/sdk";
import {
  cn,
  Dialog,
  DialogContent,
  DialogTitle,
  DirectionalIcon,
  evalFormula,
  Kbd,
  matchesText,
} from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Calculator,
  CircleHelp,
  CornerDownLeft,
  FileText,
  Languages,
  Moon,
  Package,
  Search,
  Sparkles,
  Sun,
  User,
} from "lucide-react";
import { type ComponentType, type KeyboardEvent, useId, useMemo, useState } from "react";
import { activeMenu, menuLeaves, resolveMenu } from "./nav";
import { SHORTCUTS, useOverlay } from "./overlays";
import { usePrefs } from "./prefs";
import { useStaffRoles } from "./staff";

interface PaletteEntry {
  id: string;
  label: string;
  section: string;
  icon: IconComponent;
  shortcut?: string;
  run: () => void;
  /** A real entry form opened in place; closing it returns to the palette. */
  entry?: ComponentType<{ onClose: () => void }>;
}

/** Footer hints; key names are printed as on the keyboard. */
const HINTS = [
  ["↑↓", "shell.palette.hint_move"],
  ["Enter", "shell.palette.hint_open"],
  ["Esc", "shell.palette.hint_close"],
] as const;

/** Ctrl+K: jump to any screen or run a command, keyboard first. */
export function CommandPalette() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const registry = useModules();
  const open = useOverlay((s) => s.open === "palette");
  const close = useOverlay((s) => s.close);
  const theme = usePrefs((s) => s.theme);
  const setTheme = usePrefs((s) => s.setTheme);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [formComp, setFormComp] = useState<ComponentType<{ onClose: () => void }> | null>(null);
  const listId = useId();

  const entries = useMemo<PaletteEntry[]>(() => {
    const go = (path: string) => () => void navigate({ href: path });
    const menu = activeMenu(registry);
    const nav = menu
      ? menuLeaves([
          ...menu,
          ...(registry.profile?.searchOnly
            ? resolveMenu({ ...registry.profile, menu: registry.profile.searchOnly }, registry.enabled)
            : []),
        ])
          .filter((n) => !n.overlay)
          .map((n) => ({
            id: `nav:${n.id}`,
            label: t(n.labelKey as MessageKey),
            section: t("shell.palette.section_pages"),
            icon: n.icon,
            run: go(n.path),
          }))
      : registry.enabled.flatMap((m) =>
          m.nav.map((n) => ({
            id: `nav:${n.id}`,
            label: t(n.labelKey as MessageKey),
            section: t("shell.palette.section_pages"),
            icon: n.icon,
            run: go(n.path),
          })),
        );
    const commands = registry.enabled.flatMap((m) =>
      (m.commands ?? [])
        .filter((c) => !c.profile || c.profile === registry.profile?.id)
        .map((c) => ({
          id: `cmd:${c.id}`,
          label: t(c.labelKey as MessageKey),
          section: t("shell.palette.section_actions"),
          icon: c.icon,
          shortcut: c.shortcut,
          run: go(c.path),
          entry: c.quickEntry,
        })),
    );
    const tool = (
      id: "reference" | "calculator" | "assistant" | "help",
      label: MessageKey,
      shortcut: string,
      icon: IconComponent,
    ): PaletteEntry => ({
      id: `tool:${id}`,
      label: t(label),
      section: t("shell.palette.section_actions"),
      icon,
      shortcut,
      run: () => useOverlay.getState().show(id),
    });
    const tools: PaletteEntry[] = [
      tool("reference", "shell.ref.title", SHORTCUTS.referencePane, Search),
      tool("calculator", "shell.calc.title", SHORTCUTS.calculator, Calculator),
      tool("assistant", "shell.assistant.title", SHORTCUTS.assistant, Sparkles),
      tool("help", "shell.help.title", SHORTCUTS.help, CircleHelp),
    ];
    const prefs: PaletteEntry[] = [
      {
        id: "pref:theme",
        label: theme === "dark" ? t("shell.topbar.theme_light") : t("shell.topbar.theme_dark"),
        section: t("shell.palette.section_prefs"),
        icon: theme === "dark" ? Sun : Moon,
        run: () => setTheme(theme === "dark" ? "light" : "dark"),
      },
      ...(["fa", "en", "ckb", "ar", "tr", "fr"] as const)
        .filter((l) => l !== locale)
        .map((l) => ({
          id: `pref:lang:${l}`,
          label: t("shell.palette.switch_language", { language: t(`shell.lang.${l}`) }),
          section: t("shell.palette.section_prefs"),
          icon: Languages,
          run: () => setAppLocale(l),
        })),
    ];
    return [...commands, ...tools, ...nav, ...prefs];
  }, [registry, t, navigate, theme, setTheme, locale]);

  const q = query.trim();
  // TP-249: "#code" looks up a party or item by its code only (Tahesab-style quick search).
  const byCode = q.startsWith("#");
  const needle = byCode ? q.slice(1).trim() : q;
  // TP-166: with text typed, also search parties and items (phone, code, barcode). The server
  // searches: the whole catalogue and every contact are too much to fetch for a few rows.
  const client = useCoreClient();
  const searching = open && needle.length > 0;
  // a storekeeper has no contacts, and neither job reads the list of every paper
  const roles = useStaffRoles((s) => s.roles);
  const reach = staffReach(roles);
  const parties = useQuery({
    ...capQuery(client, "core.party.search", { q: needle, limit: 20 }),
    enabled: searching && (!reach || reach.paths.has("/contacts")),
    placeholderData: keepPreviousData,
  });
  const stock = useQuery({
    ...capQuery(client, "core.item.query", {
      search: needle,
      page_size: 20,
      visibility: "all",
      sort: byCode ? "code" : "name",
      rows_only: true,
    }),
    enabled: searching,
    placeholderData: keepPreviousData,
  });
  // TP-166: documents are found by number or party name; an exact number also asks the server (old documents).
  const docs = useQuery({ ...capQuery(client, "core.document.list", {}), enabled: !reach && open && q.length > 0 });
  const docByNo = useQuery({
    ...capQuery(client, "core.document.list", { number: q }),
    enabled: !reach && open && q.length > 1 && !q.startsWith("#"),
  });
  const found = useMemo<PaletteEntry[]>(() => {
    if (!needle) return [];
    const hit = (code: string | undefined, ...f: (string | undefined)[]) =>
      byCode
        ? !!code && code.toLowerCase().startsWith(needle.toLowerCase())
        : [code, ...f].some((v) => v && matchesText(v, needle));
    return [
      ...(parties.data?.items ?? [])
        .filter((x) => hit(x.code, x.name, x.phone))
        .slice(0, 6)
        .map((x) => ({
          id: `party:${x.id}`,
          label: x.phone ? `${x.name} · ${x.phone}` : x.name,
          section: t("shell.palette.section_parties"),
          icon: User,
          run: () => void navigate({ href: `/contacts/${x.id}` }),
        })),
      ...(stock.data?.rows ?? [])
        .filter((x) => hit(x.code, x.name, x.barcode))
        .slice(0, 6)
        .map((x) => ({
          id: `item:${x.id}`,
          label: x.code ? `${x.name} · ${x.code}` : x.name,
          section: t("shell.palette.section_items"),
          icon: Package,
          run: () => void navigate({ href: `/items/${x.id}` }),
        })),
      ...(byCode
        ? []
        : [...(docByNo.data ?? []), ...(docs.data ?? [])]
            .filter((d, i, all) => all.findIndex((o) => o.id === d.id) === i)
            .filter((d) => (d.type === "sale" || d.type === "purchase") && hit(d.number, d.party_name))
            .slice(0, 6)
            .map((d) => ({
              id: `doc:${d.id}`,
              label: d.party_name ? `${d.number} · ${d.party_name}` : d.number,
              section: t("shell.palette.section_documents"),
              icon: FileText,
              run: () => void navigate({ href: `${d.type === "sale" ? "/sales" : "/purchases"}/${d.id}` }),
            }))),
    ];
  }, [needle, byCode, parties.data, stock.data, docs.data, docByNo.data, t, navigate]);
  // G-C118: "=12*5+3" answers inline; Enter copies the result (no screen to open).
  const calc = q.startsWith("=") ? evalFormula(q, false) : null;
  const calcEntry: PaletteEntry[] = calc
    ? [
        {
          id: "calc:inline",
          label: t("shell.palette.calc_result", { value: calc }),
          section: t("shell.palette.section_actions"),
          icon: Calculator,
          run: () => void navigator.clipboard?.writeText(calc),
        },
      ]
    : [];
  const results = calc
    ? calcEntry
    : byCode
      ? found
      : q
        ? [...entries.filter((e) => matchesText(e.label, q)), ...found]
        : entries;
  const current = Math.min(active, Math.max(0, results.length - 1));

  const finish = (picked: PaletteEntry | undefined) => {
    if (!picked) return;
    if (picked.entry) {
      const form = picked.entry;
      setFormComp(() => form);
      return;
    }
    close();
    setQuery("");
    setActive(0);
    picked.run();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((current + 1) % Math.max(1, results.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((current - 1 + results.length) % Math.max(1, results.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      finish(results[current]);
    }
  };

  let lastSection = "";
  const Form = formComp;
  return (
    <>
      <Dialog
        open={open && !Form}
        onOpenChange={(next) => {
          if (!next) {
            close();
            setQuery("");
            setActive(0);
          }
        }}
      >
        <DialogContent
          closeLabel={t("kit.close")}
          showCloseButton={false}
          className="top-[15%] translate-y-0 gap-0 p-0 md:max-w-xl"
        >
          <DialogTitle className="sr-only">{t("shell.palette.title")}</DialogTitle>
          <div className="flex items-center gap-2 border-b px-3">
            <Search aria-hidden className="size-4 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={t("shell.palette.placeholder")}
              aria-label={t("shell.palette.placeholder")}
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={results[current] ? `${listId}-${current}` : undefined}
              className="h-12 flex-1 bg-transparent text-body outline-none placeholder:text-muted-foreground"
              data-testid="palette-input"
            />
          </div>
          <ul id={listId} role="listbox" aria-label={t("shell.palette.title")} className="max-h-80 overflow-y-auto p-2">
            {results.length === 0 ? (
              <li className="px-3 py-8 text-center text-small text-muted-foreground">{t("kit.no_results")}</li>
            ) : null}
            {results.map((entry, n) => {
              const header = entry.section !== lastSection ? entry.section : null;
              lastSection = entry.section;
              return (
                <li key={entry.id} role="presentation">
                  {header ? (
                    <div role="presentation" className="px-2 pt-2 pb-1 text-caption font-medium text-muted-foreground">
                      {header}
                    </div>
                  ) : null}
                  <div
                    id={`${listId}-${n}`}
                    role="option"
                    aria-selected={n === current}
                    tabIndex={-1}
                    onMouseMove={() => setActive(n)}
                    onClick={() => finish(entry)}
                    onKeyDown={() => undefined}
                    className={cn(
                      "flex min-h-row cursor-pointer items-center gap-3 rounded-md px-2 py-1 text-body",
                      n === current && "bg-accent text-foreground",
                    )}
                  >
                    <DirectionalIcon icon={entry.icon} className="size-4 text-muted-foreground" />
                    <span className="flex-1 truncate">{entry.label}</span>
                    {entry.shortcut ? <Kbd>{entry.shortcut}</Kbd> : null}
                    {n === current ? (
                      <CornerDownLeft aria-hidden className="size-3.5 text-muted-foreground rtl:-scale-x-100" />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-4 border-t px-3 py-2 text-caption text-muted-foreground pointer-coarse:hidden">
            {HINTS.map(([key, label]) => (
              <span key={key} className="flex items-center gap-1.5">
                <Kbd>{key}</Kbd>
                {t(label)}
              </span>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      {open && Form ? <Form onClose={() => setFormComp(null)} /> : null}
    </>
  );
}
