/**
 * L1 contracts shared by every UI package. Modules (core-ui, gold-ui, later
 * vertical modules) describe themselves with a UiModule; the shell turns the
 * list into navigation and routes. Nothing here imports a module.
 */
import {
  type ComponentType,
  createContext,
  type SVGProps,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

export type { CallOptions, ErrorEnvelope, Result, Transport } from "@sarbast/client-core/contract";

export type IconComponent = ComponentType<SVGProps<SVGSVGElement>>;

/** Where a destination shows: always visible, or under "More" on phones. */
export type NavPlacement = "primary" | "secondary";

/** A titled section of the sidebar. Lower order first. */
export interface NavGroup {
  id: string;
  labelKey: string;
  order: number;
}

export interface NavItem {
  id: string;
  /** Sidebar section; items without a group go to the first section. */
  group?: NavGroup;
  path: string;
  /** Message key (validated by a unit test against the catalog). */
  labelKey: string;
  /** Shorter label for the phone bottom bar, when the full one is long. */
  shortLabelKey?: string;
  icon: IconComponent;
  placement: NavPlacement;
  /** Order in the rail and bottom bar; lower first. */
  order: number;
  /** Shown in the phone bottom bar (max 4 + More). */
  bottomBar?: boolean;
  /** Mirror the icon in RTL (direction-bearing icons only, UXR-R08). */
  mirrorInRtl?: boolean;
  /** Hidden from the menus while the user works in Simple mode (D12); the route itself stays reachable. */
  advancedOnly?: boolean;
}

/**
 * `default` = sidebar + header; `counter` = full-width POS layout (UX-Blueprint §6.4);
 * `bare` = no chrome at all (setup wizard, lock screen, print preview, customer display).
 */
export type RouteLayout = "default" | "counter" | "bare";

export interface ModuleRoute {
  path: string;
  component: ComponentType;
  layout?: RouteLayout;
  /** Message key of the page title. */
  titleKey: string;
  /** A document being written or read: it gets a tab in the open-draft strip. */
  draft?: boolean;
  /** Where Alt+N goes from this screen (a path, may carry a query). */
  create?: string;
}

/** A home/dashboard widget a module contributes; the dashboard lays them out by order. */
export interface ModuleWidget {
  id: string;
  order: number;
  /** Grid span on wide screens. */
  size: "sm" | "md" | "lg";
  /** Also shown on the home screen (a widget that hides itself when it has nothing to say). */
  home?: boolean;
  /** Name shown when the dashboard is customized; falls back to the id. */
  titleKey?: string;
  component: ComponentType;
}

/** An entry of the reports hub. `path` opens the report screen. */
export interface ModuleReport {
  id: string;
  titleKey: string;
  descriptionKey: string;
  /** A hook returning the values the description message needs (e.g. `{karat}`); called while the row renders. */
  useDescriptionParams?: () => Record<string, string | number>;
  /** Message key of the hub section. */
  groupKey: string;
  icon: IconComponent;
  path: string;
}

/** A page under Settings contributed by a module. */
export interface ModuleSettingsPage {
  id: string;
  titleKey: string;
  descriptionKey?: string;
  icon: IconComponent;
  order: number;
  component: ComponentType;
  /** Goes under the collapsed Advanced group instead of the module group. */
  advanced?: boolean;
  /** Controls on the page, so settings search finds them; `anchor` is the pref key set as `data-pref`. */
  searchKeys?: readonly { anchor: string; labelKey: string }[];
}

/** A command palette action (Ctrl+K). */
export interface ModuleCommand {
  id: string;
  labelKey: string;
  path: string;
  icon: IconComponent;
  /** Display-only shortcut hint, e.g. "F2". */
  shortcut?: string;
  /** Listed in the header "+" quick-create menu. */
  quick?: boolean;
  /** The real entry form, opened in place (command palette) instead of navigating; Esc/close returns to the palette. */
  quickEntry?: ComponentType<{ onClose: () => void }>;
  /** Listed in the palette under this edition profile only. */
  profile?: string;
}

/** A shell panel a menu entry can open instead of navigating (command palette, assistant, calculator, help sheet). */
export type MenuOverlay = "palette" | "assistant" | "calculator" | "help" | "about" | "whats-new" | "update";

/** Where a menu entry leads: a screen path, a module command (palette action), a reports-hub entry or a shell panel. */
export type MenuTarget =
  | {
      kind: "route";
      path: string /** Search params that pick the exact view on the target page. */;
      search?: Readonly<Record<string, string>>;
    }
  | { kind: "command"; id: string }
  | {
      kind: "report";
      id: string /** Presets for the report view (period, a mode); read from its address. */;
      search?: Readonly<Record<string, string>>;
    }
  | { kind: "overlay"; id: MenuOverlay };

/**
 * One node of an edition profile's menu tree. A node with `children` is a section or sub-menu
 * (nest as deep as needed); a node with a `target` is a destination. A destination whose target no
 * enabled module provides is left out by the shell, so a profile never shows a dead entry.
 */
export interface MenuNode {
  id: string;
  /** Message key; the profile's `messageOverrides` can re-word it. */
  labelKey: string;
  /** Optional icon; destinations fall back to the icon of the module nav item with the same path. */
  icon?: IconComponent;
  children?: readonly MenuNode[];
  /** Other paths this destination also stands for: it lights up there too. */
  also?: readonly string[];
  target?: MenuTarget;
  /** Kept in the tree but not shown (a profile can hide a node another profile shows). */
  hidden?: boolean;
}

/** One row of a profile's quick list: a shortcut to the menu node `node`, worded `labelKey`, or a divider. */
export type QuickMenuItem = { node: string; labelKey: string } | "divider";

/**
 * An edition profile (Settings holds exactly one per company): the menu tree plus the wording it
 * changes. A future edition is a new profile registered by its module; the core never changes for it.
 */
export interface EditionProfile {
  id: string;
  labelKey: string;
  descriptionKey?: string;
  menu: readonly MenuNode[];
  /** Screens the menu leaves out; Ctrl+K still finds them. */
  searchOnly?: readonly MenuNode[];
  /**
   * `sidebar` (default): the menu tree is the rail. `topbar`: the tree becomes a menu bar across the top
   * (dropdowns with nested sub-menus) and the rail only lists `quickMenu` (plus Home); phones keep the tree.
   */
  layout?: "sidebar" | "topbar";
  /** The short rail list of a `topbar` profile: menu node ids with their short caption, or a divider. */
  quickMenu?: readonly QuickMenuItem[];
  /** Maps a message key to another message key while this profile is active (re-word core labels). */
  messageOverrides?: Readonly<Record<string, string>>;
  /** True = the top bar keeps only search, notices, theme and what the modules put there. */
  plainTopbar?: () => boolean;
}
/** Profile values of the contact dialog and a patch callback for the fields a module owns. */
export interface PartyFieldsProps {
  profile: Record<string, string>;
  onChange: (patch: Record<string, string>) => void;
}

/** One account of a chart-of-accounts template; `nameKey` is a message key resolved in the setup language. */
export interface CoaTemplateRow {
  code: string;
  nameKey: string;
  type: "asset" | "liability" | "equity" | "income" | "expense";
  /** Code of the group this account sits in (the group row comes first). */
  parent?: string;
  group?: boolean;
}
/** A starter chart of accounts a company can pick at setup (the module that owns the trade defines its own). */
export interface CoaTemplate {
  id: string;
  labelKey: string;
  descriptionKey: string;
  /** Edition profile ids this template is offered for; omitted = every edition. */
  editions?: readonly string[];
  rows: readonly CoaTemplateRow[];
}

export interface UiModule {
  id: string;
  /** Name shown in Settings > Modules. */
  labelKey?: string;
  descriptionKey?: string;
  /** Optional modules can be switched off in Settings (edition switch). */
  optional?: boolean;
  nav: readonly NavItem[];
  /** Edition profiles this module defines; the shell offers them in Settings and renders the active one. */
  profiles?: readonly EditionProfile[];
  /** Starter charts of accounts offered in the setup wizard. */
  coaTemplates?: readonly CoaTemplate[];
  routes: readonly ModuleRoute[];
  widgets?: readonly ModuleWidget[];
  reports?: readonly ModuleReport[];
  settingsPages?: readonly ModuleSettingsPage[];
  commands?: readonly ModuleCommand[];
  /** Listeners and pop-ups of the module, mounted once over the whole app. Renders nothing for other editions. */
  overlay?: ComponentType;
  /** A control at the start of the header's tools. Renders nothing for other editions. */
  headerSlot?: ComponentType;
  /** A notice over every screen with the sidebar. Renders nothing for other editions. */
  bannerSlot?: ComponentType;
  /** Extra panels on the contact (party) page, e.g. the gold balance. */
  partyPanels?: readonly ComponentType<{ partyId: string }>[];
  /** Extra balance rows in the account hint dialog (مشخصات حساب), e.g. the gold balance per karat. */
  partyHint?: readonly ComponentType<{ partyId: string }>[];
  /**
   * Live world price of a metal in US dollars per troy ounce, as decimal text with two places; null
   * until a real one was read. A module may offer it to the user, never save it by itself.
   */
  useMetalPrice?: (code: "XAU" | "XAG" | "XPT") => { usd: string; updatedAt: number } | null;
  /** Extra panels under a party statement, e.g. the metal statement. */
  statementPanels?: readonly ComponentType<{ partyId: string }>[];
  /** Optional opening balance fields of the new-contact dialog (value is free text, the module posts it). */
  partyOpening?: {
    Field: ComponentType<{ value: string; onChange: (v: string) => void }>;
    usePost: () => (partyId: string, value: string, side: "owes_us" | "we_owe") => Promise<void>;
  };
  /**
   * Inputs a module adds to the contact dialog's profile (stored as profile keys). `Main` sits in the always-visible
   * block, `More` inside the folded "more details" section (`part` says which Tahesab group it renders).
   */
  partyFields?: {
    Main: ComponentType<PartyFieldsProps>;
    More: ComponentType<PartyFieldsProps & { part: "mid" | "end" }>;
  };
  /** Extra header input of the opening-balance hub (gold: metal type). */
  openingHeader?: ComponentType<{ metal: string; onMetal: (v: string) => void }>;
  /** Rows a module adds to the opening-balance hub; `order` is the Tahesab row number (1-10). */
  openingRows?: readonly {
    id: string;
    order: number;
    labelKey: string;
    addPath: string;
    listPath: string;
    /** Add the row for the metal picked in the header. */
    withMetal?: boolean;
  }[];
  /** Extra columns on the contacts list: a translated header key and a cell per party. */
  /** Role tags this module adds to the contact form (for example gold: `lab`); the tag is stored on the party. */
  partyRoles?: readonly { tag: string; labelKey: string }[];
  partyColumns?: readonly { id: string; headerKey: string; cell: ComponentType<{ partyId: string }> }[];
}

/** The modules the app was built with and which of them are switched on. */
export interface ModuleRegistry {
  all: readonly UiModule[];
  enabled: readonly UiModule[];
  isEnabled: (id: string) => boolean;
  setEnabled: (id: string, on: boolean) => void;
  /** Every profile of every module (also of switched-off modules, so Settings can offer them). */
  profiles: readonly EditionProfile[];
  /** The company's active profile; undefined while unknown, then the shell shows the plain module nav. */
  profile: EditionProfile | undefined;
  setProfile: (id: string) => void;
}

const noRegistry: ModuleRegistry = {
  all: [],
  enabled: [],
  isEnabled: () => false,
  setEnabled: () => undefined,
  profiles: [],
  profile: undefined,
  setProfile: () => undefined,
};

export const ModuleRegistryContext = createContext<ModuleRegistry>(noRegistry);

/** Read the module registry the shell provides. */
export function useModules(): ModuleRegistry {
  return useContext(ModuleRegistryContext);
}

/** One open document tab; the shell owns the store, screens only see the hooks below. */
export interface DraftScope {
  get: (field: string) => unknown;
  set: (field: string, value: unknown) => void;
  /** Drop the tab and its input (call after a successful save). */
  close: () => void;
  setTitle: (label: string) => void;
}

export const DraftScopeContext = createContext<DraftScope | null>(null);

/** `useState` that survives switching to another open-draft tab; plain state outside a draft route. */
export function useDraftState<T>(field: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const scope = useContext(DraftScopeContext);
  const [value, setValue] = useState<T>(() => {
    const saved = scope?.get(field);
    if (saved !== undefined) return saved as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  // Only values that differ from the last synced one count, so opening a screen leaves its tab clean.
  const synced = useRef(value);
  useEffect(() => {
    if (Object.is(synced.current, value)) return;
    synced.current = value;
    scope?.set(field, value);
  }, [scope, field, value]);
  return [value, setValue];
}
/** Close the tab once the new document is saved. */
export function useDraftClose(): () => void {
  const scope = useContext(DraftScopeContext);
  return useCallback(() => scope?.close(), [scope]);
}

/** Name the open tab, e.g. with the document number. */
export function useDraftTitle(label: string | undefined): void {
  const scope = useContext(DraftScopeContext);
  useEffect(() => {
    if (label) scope?.setTitle(label);
  }, [scope, label]);
}
