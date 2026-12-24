import type { EditionProfile, ModuleReport, NavGroup, NavItem, UiModule } from "@sarbast/sdk";
import { GOLD_SEARCH_KEYS, GoldPrefsPage } from "./gold-prefs";
import { GOLD_SHOP_COA } from "./coa";
import { useGoldDescriptionParams } from "./lib";
import {
  Flame,
  TrendingUp,
  BarChart3,
  CircleDollarSign,
  Calculator,
  Coins,
  DoorOpen,
  FileCheck2,
  FlaskConical,
  Archive,
  FilePen,
  Gem,
  Hammer,
  Repeat2,
  Handshake,
  LineChart,
  Lock,
  Paintbrush,
  ReceiptText,
  Scale,
  Store,
  Tags,
  Truck,
  Vault,
} from "lucide-react";
import { VoucherDefaultsPage } from "./voucher-defaults";
import { AssayScreen } from "./assay";
import { CoinsScreen } from "./coins";
import { ClosingScreen } from "./closing";
import { DraftsScreen } from "./drafts";
import { GoldItemsScreen } from "./items";
import { CounterScreen } from "./counter";
import { DisplayScreen } from "./display";
import { FixingScreen } from "./fixing";
import { GoldOpeningScreen } from "./opening";
import { ConversionScreen } from "./conversion";
import { CommitmentsScreen } from "./commitments";
import { CustodyScreen } from "./custody";
import { TaxInvoiceScreen } from "./taxinvoice";
import { PlatingScreen } from "./plating";
import { GoldCalculatorScreen } from "./gold-calculator";
import { RatesScreen } from "./rates";
import { goldMenu, goldQuickMenu } from "./profile/menu";
import { goldMessageOverrides } from "./profile/wording";
import { GoldReportScreen } from "./reports";
import { StonesScreen } from "./stones";
import { LabelRegisterScreen } from "./label-register";
import { TagRegisterScreen, TagsScreen } from "./tags";
import { VouchersScreen } from "./vouchers";
import { WholesaleScreen } from "./wholesale";
import { WorkshopScreen } from "./workshop";
import { WorksheetScreen } from "./worksheet";
import {
  AssayWidget,
  GoldBalanceCell,
  GoldBalancePanel,
  GoldHintBalance,
  GoldStatementPanel,
  GoldOpeningField,
  GoldOpeningHeader,
  GoldPartyMain,
  GoldPartyMore,
  useGoldOpeningPost,
  CoinWidget,
  GoldSettingsPage,
  GoldStartWidget,
  RateWidget,
  StockWidget,
  UnfixedWidget,
} from "./widgets";

const gold: NavGroup = { id: "gold", labelKey: "shell.nav.group.gold", order: 40 };

const nav: NavItem[] = [
  {
    id: "counter",
    group: gold,
    path: "/gold/counter",
    labelKey: "gold.nav.counter",
    icon: Store,
    order: 40,
    placement: "primary",
  },
  {
    id: "gold-vouchers",
    group: gold,
    path: "/gold/vouchers",
    labelKey: "gold.nav.vouchers",
    icon: ReceiptText,
    order: 40.5,
    placement: "secondary",
  },
  {
    id: "gold-opening",
    group: gold,
    path: "/gold/opening",
    labelKey: "gold.nav.opening",
    icon: DoorOpen,
    order: 40.7,
    placement: "secondary",
  },
  {
    id: "gold-assay",
    group: gold,
    path: "/gold/assay",
    labelKey: "gold.nav.assay",
    icon: FlaskConical,
    order: 40.7,
    placement: "secondary",
  },
  {
    id: "gold-coins",
    group: gold,
    path: "/gold/coins",
    labelKey: "gold.nav.coins",
    icon: CircleDollarSign,
    order: 40.8,
    placement: "secondary",
  },
  {
    id: "gold-closing",
    group: gold,
    path: "/gold/closing",
    labelKey: "gold.nav.closing",
    icon: Archive,
    order: 40.73,
    placement: "secondary",
  },
  {
    id: "gold-drafts",
    group: gold,
    path: "/gold/drafts",
    labelKey: "gold.nav.drafts",
    icon: FilePen,
    order: 40.72,
    placement: "secondary",
  },
  {
    id: "gold-items",
    group: gold,
    path: "/gold/items",
    labelKey: "gold.nav.items",
    icon: Gem,
    order: 40.75,
    placement: "secondary",
  },
  {
    id: "gold-stones",
    group: gold,
    path: "/gold/stones",
    labelKey: "gold.nav.stones",
    icon: Gem,
    order: 40.85,
    placement: "secondary",
  },
  {
    id: "gold-plating",
    group: gold,
    path: "/gold/plating",
    labelKey: "gold.nav.plating",
    icon: Paintbrush,
    order: 40.87,
    placement: "secondary",
  },
  {
    id: "gold-conversion",
    group: gold,
    path: "/gold/conversion",
    labelKey: "gold.nav.conversion",
    icon: Repeat2,
    order: 40.75,
    placement: "secondary",
  },
  {
    id: "gold-custody",
    group: gold,
    path: "/gold/custody",
    labelKey: "gold.nav.custody",
    icon: Vault,
    order: 40.88,
    placement: "secondary",
  },
  {
    id: "gold-commitments",
    group: gold,
    path: "/gold/commitments",
    labelKey: "gold.nav.commitments",
    icon: Vault,
    order: 40.89,
    placement: "secondary",
  },
  {
    id: "gold-tax",
    group: gold,
    path: "/gold/tax",
    labelKey: "gold.nav.tax",
    icon: FileCheck2,
    order: 40.89,
    placement: "secondary",
  },
  {
    id: "gold-worksheet",
    group: gold,
    path: "/gold/worksheet",
    labelKey: "gold.nav.worksheet",
    icon: Calculator,
    order: 40.88,
    placement: "secondary",
  },
  {
    id: "gold-workshop",
    group: gold,
    path: "/gold/workshop",
    labelKey: "gold.nav.workshop",
    icon: Hammer,
    order: 40.9,
    placement: "secondary",
  },
  {
    id: "gold-rates",
    group: gold,
    path: "/gold/rates",
    labelKey: "gold.nav.rates",
    icon: Coins,
    order: 41,
    placement: "secondary",
  },
  {
    id: "gold-calculator",
    group: gold,
    path: "/gold/calculator",
    labelKey: "gold.nav.calculator",
    icon: Calculator,
    order: 41.5,
    placement: "secondary",
  },
  {
    id: "gold-tags",
    group: gold,
    path: "/gold/tags",
    labelKey: "gold.nav.tags",
    icon: Tags,
    order: 42,
    placement: "secondary",
  },
  {
    id: "gold-fixing",
    group: gold,
    path: "/gold/fixing",
    labelKey: "gold.nav.fixing",
    icon: Handshake,
    order: 43,
    placement: "secondary",
  },
  {
    id: "gold-wholesale",
    group: gold,
    path: "/gold/wholesale",
    labelKey: "gold.nav.wholesale",
    icon: Truck,
    order: 44,
    placement: "secondary",
  },
];

const report = (id: string, icon: ModuleReport["icon"]): ModuleReport => ({
  id: `gold_${id}`,
  titleKey: `gold.report.name.${id}`,
  descriptionKey: `gold.report.desc.${id}`,
  useDescriptionParams: useGoldDescriptionParams,
  groupKey: "gold.report.group",
  icon,
  path: `/gold/reports/${id}`,
});

/** A server report (`gold_*` id) shown by the core report screen: filter, group, export, print. */
const serverReport = (id: string, icon: ModuleReport["icon"]): ModuleReport => ({
  ...report(id, icon),
  id: `gold_${id}`,
  path: `/reports/gold_${id}`,
});

/** Gold/Jewelry edition: switched on in Settings > Modules; only composition.ts imports it. */
const goldProfile: EditionProfile = {
  id: "gold",
  labelKey: "core.edition.gold",
  descriptionKey: "core.edition.gold_hint",
  menu: goldMenu,
  layout: "topbar",
  quickMenu: goldQuickMenu,
  messageOverrides: goldMessageOverrides,
};

export const goldModule: UiModule = {
  id: "gold",
  labelKey: "gold.module.name",
  descriptionKey: "gold.module.description",
  optional: true,
  nav,
  profiles: [goldProfile],
  coaTemplates: [GOLD_SHOP_COA],
  routes: [
    { path: "/gold/counter", component: CounterScreen, layout: "counter", titleKey: "gold.nav.counter" },
    { path: "/gold/vouchers", component: VouchersScreen, titleKey: "gold.nav.vouchers" },
    { path: "/gold/opening", component: GoldOpeningScreen, titleKey: "gold.nav.opening" },
    { path: "/gold/assay", component: AssayScreen, titleKey: "gold.nav.assay" },
    { path: "/gold/coins", component: CoinsScreen, titleKey: "gold.nav.coins" },
    { path: "/gold/drafts", component: DraftsScreen, titleKey: "gold.nav.drafts" },
    { path: "/gold/closing", component: ClosingScreen, titleKey: "gold.nav.closing" },
    { path: "/gold/items", component: GoldItemsScreen, titleKey: "gold.nav.items" },
    { path: "/gold/stones", component: StonesScreen, titleKey: "gold.nav.stones" },
    { path: "/gold/plating", component: PlatingScreen, titleKey: "gold.nav.plating" },
    { path: "/gold/conversion", component: ConversionScreen, titleKey: "gold.nav.conversion" },
    { path: "/gold/custody", component: CustodyScreen, titleKey: "gold.nav.custody" },
    { path: "/gold/commitments", component: CommitmentsScreen, titleKey: "gold.nav.commitments" },
    { path: "/gold/tax", component: TaxInvoiceScreen, titleKey: "gold.nav.tax" },
    { path: "/gold/worksheet", component: WorksheetScreen, titleKey: "gold.nav.worksheet" },
    { path: "/gold/workshop", component: WorkshopScreen, titleKey: "gold.nav.workshop" },
    { path: "/gold/rates", component: RatesScreen, titleKey: "gold.nav.rates" },
    { path: "/gold/calculator", component: GoldCalculatorScreen, titleKey: "gold.nav.calculator" },
    { path: "/gold/tags", component: TagsScreen, titleKey: "gold.nav.tags" },
    { path: "/gold/tags/new", component: TagRegisterScreen, titleKey: "gold.menu.tags_register" },
    { path: "/gold/tags/without-card", component: LabelRegisterScreen, titleKey: "gold.tags.without_card" },
    { path: "/gold/fixing", component: FixingScreen, titleKey: "gold.nav.fixing" },
    { path: "/gold/wholesale", component: WholesaleScreen, titleKey: "gold.nav.wholesale" },
    { path: "/gold/reports/$id", component: GoldReportScreen, titleKey: "gold.report.title" },
    { path: "/gold/display", component: DisplayScreen, layout: "bare", titleKey: "gold.display.title" },
  ],
  widgets: [
    { id: "gold-start", order: 5, size: "lg", home: true, titleKey: "gold.start.title", component: GoldStartWidget },
    { id: "gold-rate", order: 10, size: "sm", component: RateWidget },
    { id: "gold-stock", order: 11, size: "md", component: StockWidget },
    { id: "gold-unfixed", order: 12, size: "sm", component: UnfixedWidget },
    { id: "gold-coins", order: 13, size: "sm", component: CoinWidget },
    { id: "gold-assay", order: 14, size: "sm", component: AssayWidget },
  ],
  reports: [
    report("box_status", Vault),
    report("stock_by_karat", Scale),
    report("rate_history", LineChart),
    report("unfixed", BarChart3),
    report("balance_heads", Scale),
    serverReport("tag_profit", TrendingUp),
    serverReport("melted", Flame),
    serverReport("melted_profit", Flame),
    serverReport("position_cost", Coins),
    serverReport("coin_count", Coins),
    serverReport("made_turnover", TrendingUp),
    serverReport("made_stones", TrendingUp),
    serverReport("conditional", FlaskConical),
    serverReport("party_balances", Scale),
  ],
  settingsPages: [
    {
      id: "gold-prefs",
      titleKey: "gold.prefs.title",
      descriptionKey: "gold.prefs.description",
      icon: Gem,
      order: 52,
      component: GoldPrefsPage,
      advanced: true,
      searchKeys: GOLD_SEARCH_KEYS,
    },
    {
      id: "gold",
      titleKey: "gold.settings.title",
      descriptionKey: "gold.settings.description",
      icon: Gem,
      order: 50,
      component: GoldSettingsPage,
    },
    {
      id: "gold-voucher-descs",
      titleKey: "gold.voucher.defaults.title",
      descriptionKey: "gold.voucher.defaults.description",
      icon: ReceiptText,
      order: 51,
      component: VoucherDefaultsPage,
    },
  ],
  commands: [
    { id: "gold-counter", labelKey: "gold.command.counter", path: "/gold/counter", icon: Store, quick: true },
    { id: "gold-rates", labelKey: "gold.command.rates", path: "/gold/rates", icon: Coins },
    { id: "gold-voucher", labelKey: "gold.command.voucher", path: "/gold/vouchers", icon: ReceiptText, quick: true },
    { id: "gold-assay", labelKey: "gold.nav.assay", path: "/gold/assay", icon: FlaskConical },
    {
      id: "gold-coins",
      labelKey: "gold.nav.coins",
      path: "/gold/coins",
      icon: CircleDollarSign,
    },
    { id: "gold-items", labelKey: "gold.nav.items", path: "/gold/items", icon: Gem },
    { id: "gold-stones", labelKey: "gold.nav.stones", path: "/gold/stones", icon: Gem },
    { id: "gold-plating", labelKey: "gold.nav.plating", path: "/gold/plating", icon: Paintbrush },
    { id: "gold-conversion", labelKey: "gold.nav.conversion", path: "/gold/conversion", icon: Repeat2 },
    { id: "gold-custody", labelKey: "gold.nav.custody", path: "/gold/custody", icon: Vault },
    { id: "gold-commitments", labelKey: "gold.nav.commitments", path: "/gold/commitments", icon: Vault },
    { id: "gold-tax", labelKey: "gold.nav.tax", path: "/gold/tax", icon: FileCheck2 },
    { id: "gold-worksheet", labelKey: "gold.nav.worksheet", path: "/gold/worksheet", icon: Calculator },
    { id: "gold-workshop", labelKey: "gold.nav.workshop", path: "/gold/workshop", icon: Hammer },
    { id: "gold-tags-without-card", labelKey: "gold.tags.without_card", path: "/gold/tags/without-card", icon: Tags },
    { id: "gold-fix", labelKey: "gold.command.fix", path: "/gold/fixing", icon: Lock },
  ],
  partyPanels: [GoldBalancePanel],
  partyHint: [GoldHintBalance],
  statementPanels: [GoldStatementPanel],
  partyRoles: [{ tag: "lab", labelKey: "gold.party_role.lab" }],
  partyOpening: { Field: GoldOpeningField, usePost: useGoldOpeningPost },
  partyFields: { Main: GoldPartyMain, More: GoldPartyMore },
  openingHeader: GoldOpeningHeader,
  openingRows: [
    {
      id: "gold-melted",
      order: 1,
      labelKey: "gold.opening_hub.melted",
      addPath: "/gold/opening",
      listPath: "/gold/opening",
      withMetal: true,
    },
    {
      id: "gold-made",
      order: 2,
      labelKey: "gold.opening_hub.made",
      addPath: "/gold/opening",
      listPath: "/gold/opening",
      withMetal: true,
    },
    { id: "gold-tagged", order: 3, labelKey: "gold.opening_hub.tagged", addPath: "/gold/tags", listPath: "/gold/tags" },
    {
      id: "gold-stones",
      order: 8,
      labelKey: "gold.opening_hub.stones",
      addPath: "/gold/stones",
      listPath: "/gold/stones",
    },
    { id: "gold-coins", order: 9, labelKey: "gold.opening_hub.coins", addPath: "/gold/coins", listPath: "/gold/coins" },
  ],
  partyColumns: [{ id: "gold_balance", headerKey: "gold.party.balance_column", cell: GoldBalanceCell }],
};
