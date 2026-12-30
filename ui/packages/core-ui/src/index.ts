import type { ModuleCommand, ModuleReport, ModuleRoute, NavGroup, NavItem, UiModule } from "@sarbast/sdk";
import { YearBanner } from "./years";
import { useMetalPrice } from "./market/live";
import {
  CalendarClock,
  CalendarDays,
  Camera,
  ScanBarcode,
  ArrowLeftRight,
  BadgeDollarSign,
  BarChart3,
  BookOpenText,
  Boxes,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  DoorOpen,
  Coins,
  FileClock,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Globe,
  HandCoins,
  House,
  Inbox,
  CreditCard,
  Landmark,
  LayoutDashboard,
  Code2,
  LifeBuoy,
  MessageSquare,
  Sparkles,
  Package,
  PackageSearch,
  Percent,
  PieChart,
  Receipt,
  ScrollText,
  Settings,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  Upload,
  UserPlus,
  Users,
  Wallet,
  ShoppingBasket,
  Wand2,
} from "lucide-react";
import { ClassicItem, ClassicItems } from "./classic/goods";
import { ClassicItemEdit, ClassicItemNew } from "./classic/goods-form";
import { ClassicInvoiceEdit, ClassicPurchaseNew, ClassicSaleNew } from "./classic/invoice-form";
import { ClassicInvoicePrint } from "./classic/invoice-print";
import { ClassicInvoice } from "./classic/invoice-view";
import { ClassicInvoices } from "./classic/invoices";
import { ClassicMovement, ClassicMovementNew, ClassicMovements } from "./classic/movements";
import { ClassicEntry, ClassicJournal } from "./classic/books";
import { ClassicJournalEdit, ClassicJournalNew } from "./classic/journal-form";
import { ClassicBank, ClassicBankEdit, ClassicBankNew, ClassicBanks } from "./classic/banks";
import { ClassicExpense, ClassicExpenseEdit, ClassicExpenseNew, ClassicExpenses } from "./classic/expenses";
import { ClassicPayment, ClassicPayments } from "./classic/money";
import { ClassicPaymentEdit, ClassicPaymentNew } from "./classic/money-form";
import { classic } from "./classic/pages";
import { ClassicCompanyEdit, ClassicCompanyNew, ClassicCompanyView } from "./classic/office-companies";
import { ClassicYears } from "./classic/office-data";
import { ClassicHome, ShopHeader } from "./classic/office-home";
import { ClassicSettings } from "./classic/office-pages";
import { ClassicLedger, classicReport } from "./classic/report-pages";
import { ClassicDebts } from "./classic/people-debts";
import { ClassicPeople, ClassicPersonEdit, ClassicPersonNew } from "./classic/people";
import { ClassicStatement } from "./classic/people-statement";
import { ClassicPerson, ClassicPersonInvoices } from "./classic/people-view";
import { ClassicStock, ClassicStockByWarehouse } from "./classic/stock";
import { ClassicWarehouse, ClassicWarehouseEdit, ClassicWarehouseNew, ClassicWarehouses } from "./classic/warehouses";
import { AccountsScreen } from "./screens/accounting";
import { MessagesScreen } from "./screens/messages";
import { TaxPortalScreen } from "./screens/tax-portal";
import { DocumentsScreen, JournalListScreen } from "./screens/documents";
import { JournalScreen } from "./screens/journal";
import { OpeningScreen } from "./screens/opening";
import { ImportWizardScreen } from "./screens/import-wizard";
import { LedgerScreen } from "./screens/ledger";
import { DebtsScreen, FollowUpsScreen } from "./screens/people-reports";
import { ContactScreen, ContactsScreen } from "./screens/contacts";
import { ShopLabelsScreen } from "./screens/shop-labels";
import { ShopOrderScreen } from "./screens/shop-order";
import { ShopPricesScreen } from "./screens/shop-prices";
import { WarehouseGoodsScreen } from "./screens/warehouse-goods";
import { DashboardScreen } from "./screens/dashboard";
import { LockScreen, SetupScreen } from "./screens/entry";
import { HomeScreen } from "./screens/home";
import {
  BarcodeManagerScreen,
  CalendarScreen,
  CurrencyRatesScreen,
  WebcamScreen,
  WidgetsResetScreen,
} from "./screens/tools";
import { ClubScreen } from "./screens/club";
import { CreditPayScreen, PosScreen } from "./screens/paylink";
import { PosSettlementScreen, PosTerminalsPage } from "./screens/pos-terminal";
import { AccountReviewScreen } from "./screens/review";
import { InboxScreen } from "./screens/inbox";
import {
  PurchaseEditScreen,
  PurchaseNewScreen,
  PurchasesListScreen,
  PurchaseViewScreen,
  SaleEditScreen,
  SaleNewScreen,
  SalesListScreen,
  SaleViewScreen,
} from "./screens/invoices";
import { ItemScreen, ItemsScreen, StockScreen } from "./screens/items";
import { StockCountScreen } from "./screens/stock-count";
import { TransfersScreen, WarehousesScreen } from "./screens/warehouses";
import { ZhmeryarImportScreen } from "./screens/zhmeryar-import";
import { BanksScreen, MoneyScreen } from "./screens/money";
import { PortalScreen } from "./screens/portal";
import { QuickContact, QuickItem, QuickJournal, QuickPayment, QuickReceipt } from "./screens/quick-entry";
import { InstalmentsScreen } from "./screens/instalments";
import { ExpensesScreen } from "./screens/expenses";
import { TransferReadingScreen } from "./screens/transfer-reading";
import { BankRecScreen, CashCountScreen, ChequesScreen, CloseScreen } from "./screens/ops";
import { PrintScreen } from "./screens/print";
import { ReportsHubScreen, ReportViewScreen } from "./screens/reports";
import { SettingsScreen } from "./screens/settings";
import { AssistantScreen } from "./assistant/ai-panel";
import { CounterScreen } from "./smart/counter";
import { ShopImportScreen } from "./smart/shop-import";
import { SmartBoxScreen } from "./smart/smart-box";
import { SmartLayer } from "./smart/smart-layer";
import { DeveloperScreen } from "./screens/developer";
import { AuditScreen, HelpScreen, ImportScreen } from "./screens/system";
import { generalProfile } from "./profile/general";
import { inventoryProfile } from "./profile/inventory";

const group = (id: string, order: number): NavGroup => ({ id, labelKey: `shell.nav.group.${id}`, order });
const overview = group("overview", 0);
const trade = group("trade", 10);
const money = group("money", 15);
const stock = group("stock", 20);
const accounting = group("accounting", 30);
const insights = group("insights", 50);
const system = group("system", 90);

type Entry = Omit<NavItem, "group" | "labelKey" | "placement"> & { placement?: NavItem["placement"] };

const navIn = (g: NavGroup, entries: Entry[]): NavItem[] =>
  entries.map((e) => ({ placement: "secondary", ...e, group: g, labelKey: `core.nav.${e.id.replace("-", "_")}` }));

const nav: NavItem[] = [
  ...navIn(overview, [
    { id: "home", path: "/", icon: House, placement: "primary", order: 0, bottomBar: true },
    { id: "dashboard", path: "/dashboard", icon: LayoutDashboard, placement: "primary", order: 1 },
    { id: "inbox", path: "/inbox", icon: Inbox, order: 2 },
  ]),
  ...navIn(trade, [
    {
      id: "sales",
      path: "/sales",
      shortLabelKey: "core.nav.sales_short",
      icon: ShoppingCart,
      placement: "primary",
      order: 10,
      bottomBar: true,
    },
    { id: "purchases", path: "/purchases", icon: ShoppingBag, order: 11 },
    { id: "contacts", path: "/contacts", icon: Users, placement: "primary", order: 12, bottomBar: true },
    { id: "portal", path: "/portal", icon: Globe, order: 12.3 },
    { id: "messages", path: "/messages", icon: MessageSquare, order: 12.5 },
  ]),
  ...navIn(money, [
    {
      id: "money",
      path: "/money",
      shortLabelKey: "core.nav.money_short",
      icon: ArrowLeftRight,
      placement: "primary",
      order: 15,
      bottomBar: true,
    },
    { id: "cheques", path: "/cheques", icon: Receipt, order: 16 },
    { id: "instalments", path: "/instalments", icon: CalendarClock, order: 16.5 },
    { id: "expenses", path: "/expenses", icon: Wallet, order: 16.8 },
    { id: "transfer-reading", path: "/transfer-reading", icon: ArrowLeftRight, order: 16.7 },
    { id: "bank-rec", path: "/bank-rec", icon: Landmark, order: 17 },
    { id: "cash-count", path: "/cash-count", icon: Coins, order: 18 },
  ]),
  ...navIn(stock, [
    { id: "items", path: "/items", icon: Package, placement: "primary", order: 20 },
    { id: "stock", path: "/stock", icon: Boxes, order: 21 },
    { id: "stock-count", path: "/stock/count", icon: ClipboardCheck, order: 22 },
  ]),
  ...navIn(accounting, [
    { id: "documents", path: "/documents", icon: FileText, order: 30 },
    { id: "accounts", path: "/accounts", icon: FolderTree, order: 31 },
    { id: "ledger", path: "/ledger", icon: BookOpenText, order: 32 },
    { id: "journal", path: "/journal", icon: FilePlus2, order: 33, advancedOnly: true },
    { id: "opening", path: "/opening", icon: DoorOpen, order: 34 },
    { id: "close", path: "/close", icon: CalendarCheck, order: 37 },
  ]),
  ...navIn(insights, [{ id: "reports", path: "/reports", icon: BarChart3, placement: "primary", order: 50 }]),
  ...navIn(system, [
    { id: "settings", path: "/settings", icon: Settings, order: 90 },
    { id: "audit", path: "/audit", icon: FileClock, order: 91, advancedOnly: true },
    { id: "shop-import", path: "/shop-import", icon: Upload, order: 91, advancedOnly: true },
    { id: "import", path: "/import", icon: Upload, order: 92, advancedOnly: true },
    { id: "import-wizard", path: "/import-wizard", icon: Upload, order: 93, advancedOnly: true },
    { id: "developer", path: "/developer", icon: Code2, order: 92.5, advancedOnly: true },
    { id: "assistant", path: "/assistant", icon: Sparkles, order: 92.7 },
    { id: "smart", path: "/smart", icon: Wand2, order: 1.5 },
    { id: "counter", path: "/counter", icon: ShoppingBasket, order: 4.5 },
    { id: "help", path: "/help", icon: LifeBuoy, order: 93 },
  ]),
];

const routes: ModuleRoute[] = [
  { path: "/", component: classic(ClassicHome, HomeScreen), titleKey: "core.nav.home" },
  { path: "/dashboard", component: DashboardScreen, titleKey: "core.nav.dashboard" },
  { path: "/club", component: ClubScreen, titleKey: "core.club.title" },
  { path: "/pos", component: PosScreen, titleKey: "core.paylink.pos_title" },
  { path: "/credit-pay", component: CreditPayScreen, titleKey: "core.paylink.credit_title" },
  { path: "/pos-settlement", component: PosSettlementScreen, titleKey: "core.pos.settle_title" },
  { path: "/account-review", component: AccountReviewScreen, titleKey: "core.review.title" },
  { path: "/calendar", component: CalendarScreen, titleKey: "core.calendar.title" },
  { path: "/barcode-manager", component: BarcodeManagerScreen, titleKey: "core.barcode.title" },
  { path: "/webcam", component: WebcamScreen, titleKey: "core.webcam.title" },
  { path: "/widgets-reset", component: WidgetsResetScreen, titleKey: "core.widgets.reset" },
  { path: "/currency-rates", component: CurrencyRatesScreen, titleKey: "core.home.rates" },
  { path: "/inbox", component: InboxScreen, titleKey: "core.nav.inbox" },
  {
    path: "/sales",
    component: classic(ClassicInvoices, SalesListScreen),
    titleKey: "core.nav.sales",
    create: "/sales/new",
  },
  {
    path: "/sales/new",
    component: classic(ClassicSaleNew, SaleNewScreen),
    titleKey: "core.action.new_sale",
    draft: true,
  },
  {
    path: "/sales/$id",
    component: classic(ClassicInvoice, SaleViewScreen),
    titleKey: "core.nav.sales",
    draft: true,
    create: "/sales/new",
  },
  {
    path: "/sales/$id/edit",
    component: classic(ClassicInvoiceEdit, SaleEditScreen),
    titleKey: "core.shop.edit",
    draft: true,
  },
  {
    path: "/purchases",
    component: classic(ClassicInvoices, PurchasesListScreen),
    titleKey: "core.nav.purchases",
    create: "/purchases/new",
  },
  {
    path: "/purchases/new",
    component: classic(ClassicPurchaseNew, PurchaseNewScreen),
    titleKey: "core.action.new_purchase",
    draft: true,
  },
  {
    path: "/purchases/$id",
    component: classic(ClassicInvoice, PurchaseViewScreen),
    titleKey: "core.nav.purchases",
    draft: true,
    create: "/purchases/new",
  },
  {
    path: "/purchases/$id/edit",
    component: classic(ClassicInvoiceEdit, PurchaseEditScreen),
    titleKey: "core.shop.edit",
    draft: true,
  },
  { path: "/portal", component: PortalScreen, titleKey: "core.nav.portal" },
  {
    path: "/contacts",
    component: classic(ClassicPeople, ContactsScreen),
    titleKey: "core.nav.contacts",
    create: "/contacts?new=1",
  },
  { path: "/contacts/debts", component: classic(ClassicDebts, DebtsScreen), titleKey: "core.people.debts.title" },
  { path: "/contacts/follow-ups", component: FollowUpsScreen, titleKey: "core.people.follow.title" },
  { path: "/contacts/new", component: ClassicPersonNew, titleKey: "core.nav.contacts" },
  { path: "/contacts/$id/edit", component: ClassicPersonEdit, titleKey: "core.nav.contacts" },
  { path: "/contacts/$id/invoices", component: ClassicPersonInvoices, titleKey: "core.nav.contacts" },
  { path: "/contacts/$id/statement", component: ClassicStatement, titleKey: "core.nav.contacts" },
  { path: "/contacts/$id", component: classic(ClassicPerson, ContactScreen), titleKey: "core.nav.contacts" },
  { path: "/messages", component: MessagesScreen, titleKey: "core.nav.messages" },
  { path: "/tax-portal", component: TaxPortalScreen, titleKey: "core.einvoice.title" },
  {
    path: "/money",
    component: classic(ClassicPayments, MoneyScreen),
    titleKey: "core.nav.money",
    create: "/money?new=receipt",
  },
  { path: "/money/new", component: ClassicPaymentNew, titleKey: "core.nav.money" },
  { path: "/money/$id/edit", component: ClassicPaymentEdit, titleKey: "core.nav.money" },
  { path: "/money/$id", component: ClassicPayment, titleKey: "core.nav.money" },
  { path: "/items", component: classic(ClassicItems, ItemsScreen), titleKey: "core.nav.items", create: "/items?new=1" },
  { path: "/items/new", component: ClassicItemNew, titleKey: "core.nav.items" },
  { path: "/items/$id/edit", component: ClassicItemEdit, titleKey: "core.nav.items" },
  { path: "/items/$id", component: classic(ClassicItem, ItemScreen), titleKey: "core.nav.items" },
  { path: "/stock", component: classic(ClassicStock, StockScreen), titleKey: "core.nav.stock" },
  { path: "/stock/by-warehouse", component: ClassicStockByWarehouse, titleKey: "core.nav.stock" },
  { path: "/movements", component: ClassicMovements, titleKey: "core.shopmenu.movements" },
  { path: "/movements/new", component: ClassicMovementNew, titleKey: "core.shopmenu.movements" },
  { path: "/movements/$id", component: ClassicMovement, titleKey: "core.shopmenu.movements" },
  { path: "/stock/count", component: StockCountScreen, titleKey: "core.nav.stock_count" },
  { path: "/import/zhmeryar", component: ZhmeryarImportScreen, titleKey: "core.zhmeryar.title" },
  { path: "/warehouses", component: classic(ClassicWarehouses, WarehousesScreen), titleKey: "core.nav.warehouses" },
  { path: "/warehouses/new", component: ClassicWarehouseNew, titleKey: "core.nav.warehouses" },
  { path: "/warehouses/$id/edit", component: ClassicWarehouseEdit, titleKey: "core.nav.warehouses" },
  {
    path: "/warehouses/$id",
    component: classic(ClassicWarehouse, WarehouseGoodsScreen),
    titleKey: "core.nav.warehouses",
  },
  { path: "/prices", component: ShopPricesScreen, titleKey: "core.price.title" },
  { path: "/labels", component: ShopLabelsScreen, titleKey: "core.label.title" },
  { path: "/order", component: ShopOrderScreen, titleKey: "core.order.title" },
  { path: "/stock/transfers", component: TransfersScreen, titleKey: "core.nav.transfers" },
  { path: "/documents", component: DocumentsScreen, titleKey: "core.nav.documents", create: "/journal/new" },
  { path: "/accounts", component: AccountsScreen, titleKey: "core.nav.accounts" },
  { path: "/ledger", component: classic(ClassicLedger, LedgerScreen), titleKey: "core.nav.ledger" },
  {
    path: "/journal",
    component: classic(ClassicJournal, JournalListScreen),
    titleKey: "core.nav.journal_list",
    create: "/journal/new",
  },
  {
    path: "/journal/new",
    component: classic(ClassicJournalNew, JournalScreen),
    titleKey: "core.nav.journal",
    draft: true,
  },
  { path: "/journal/$id", component: ClassicEntry, titleKey: "core.nav.journal" },
  { path: "/journal/$id/edit", component: ClassicJournalEdit, titleKey: "core.nav.journal" },
  { path: "/opening", component: OpeningScreen, titleKey: "core.nav.opening", draft: true },
  { path: "/import-wizard", component: ImportWizardScreen, titleKey: "core.nav.import_wizard" },
  { path: "/cheques", component: ChequesScreen, titleKey: "core.nav.cheques" },
  { path: "/instalments", component: InstalmentsScreen, titleKey: "core.nav.instalments" },
  { path: "/expenses", component: classic(ClassicExpenses, ExpensesScreen), titleKey: "core.nav.expenses" },
  { path: "/expenses/new", component: ClassicExpenseNew, titleKey: "core.nav.expenses" },
  { path: "/expenses/$id/edit", component: ClassicExpenseEdit, titleKey: "core.nav.expenses" },
  { path: "/expenses/$id", component: ClassicExpense, titleKey: "core.nav.expenses" },
  { path: "/transfer-reading", component: TransferReadingScreen, titleKey: "core.nav.transfer_reading" },
  { path: "/bank-rec", component: BankRecScreen, titleKey: "core.nav.bank_rec" },
  { path: "/cash-count", component: CashCountScreen, titleKey: "core.nav.cash_count" },
  { path: "/banks", component: classic(ClassicBanks, BanksScreen), titleKey: "core.shopmenu.banks" },
  { path: "/banks/new", component: ClassicBankNew, titleKey: "core.shopmenu.banks" },
  { path: "/banks/$id/edit", component: ClassicBankEdit, titleKey: "core.shopmenu.banks" },
  { path: "/banks/$id", component: ClassicBank, titleKey: "core.shopmenu.banks" },
  { path: "/close", component: classic(ClassicYears, CloseScreen), titleKey: "core.nav.close" },
  { path: "/reports", component: ReportsHubScreen, titleKey: "core.nav.reports" },
  {
    path: "/reports/$id",
    component: classic(classicReport(ReportViewScreen), ReportViewScreen),
    titleKey: "core.nav.reports",
  },
  { path: "/settings", component: ClassicSettings, titleKey: "core.nav.settings" },
  { path: "/settings/$section", component: ClassicSettings, titleKey: "core.nav.settings" },
  {
    path: "/settings/companies/new",
    component: classic(ClassicCompanyNew, SettingsScreen),
    titleKey: "core.nav.settings",
  },
  {
    path: "/settings/companies/$slug",
    component: classic(ClassicCompanyView, SettingsScreen),
    titleKey: "core.nav.settings",
  },
  {
    path: "/settings/companies/$slug/edit",
    component: classic(ClassicCompanyEdit, SettingsScreen),
    titleKey: "core.nav.settings",
  },
  { path: "/audit", component: AuditScreen, titleKey: "core.nav.audit" },
  { path: "/shop-import", component: ShopImportScreen, titleKey: "core.shop_import.title" },
  { path: "/import", component: ImportScreen, titleKey: "core.nav.import" },
  { path: "/developer", component: DeveloperScreen, titleKey: "core.nav.developer" },
  { path: "/assistant", component: AssistantScreen, titleKey: "core.nav.assistant" },
  { path: "/smart", component: SmartBoxScreen, titleKey: "core.smart.title" },
  { path: "/counter", component: CounterScreen, titleKey: "core.counter.title" },
  { path: "/help", component: HelpScreen, titleKey: "core.nav.help" },
  { path: "/setup", component: SetupScreen, titleKey: "core.setup.title", layout: "bare" },
  { path: "/lock", component: LockScreen, titleKey: "core.lock.title", layout: "bare" },
  {
    path: "/print/$id",
    component: classic(ClassicInvoicePrint, PrintScreen),
    titleKey: "core.invoice.print",
    layout: "bare",
  },
];

const report = (id: string, groupId: string, icon: ModuleReport["icon"]): ModuleReport => ({
  id,
  titleKey: `core.report.name.${id}`,
  descriptionKey: `core.report.desc.${id}`,
  groupKey: `core.report.group.${groupId}`,
  icon,
  path: `/reports/${id}`,
});

const reports: ModuleReport[] = [
  report("profit_loss", "financial", TrendingUp),
  report("balance_sheet", "financial", Landmark),
  report("trial_balance", "financial", ScrollText),
  report("daybook", "financial", BookOpenText),
  report("vat", "financial", Percent),
  report("cash_flow", "financial", Wallet),
  report("aged_receivables", "financial", HandCoins),
  report("sales_daily", "sales", BarChart3),
  report("sales_by_item", "sales", PieChart),
  report("sales_by_customer", "sales", Users),
  report("party_list", "sales", Users),
  report("item_performance", "sales", PieChart),
  report("price_archive", "stock", PackageSearch),
  report("bank_accounts", "financial", Landmark),
  report("cheque_status", "financial", Landmark),
  report("currency_split", "financial", Coins),
  report("value_dates", "financial", HandCoins),
  report("stock_valuation", "stock", PackageSearch),
  report("account_balances", "accountant", Wallet),
  report("expenses_by_category", "my_money", Coins),
  report("purchases_by_supplier", "my_goods", Users),
  report("purchases_by_item", "my_goods", PackageSearch),
  report("sales_by_category", "my_sales", PieChart),
  report("sales_by_seller", "my_sales", Users),
  report("sales_by_hour", "my_sales", BarChart3),
  report("sales_by_weekday", "my_sales", BarChart3),
  report("unpaid_invoices", "my_people", HandCoins),
  report("discounts_given", "my_sales", Percent),
  report("returns", "my_sales", ScrollText),
  report("sold_without_cost", "my_goods", PackageSearch),
  report("stock_movement", "stock", ArrowLeftRight),
];

const commands: ModuleCommand[] = [
  { id: "smart", labelKey: "core.smart.title", path: "/smart", icon: Wand2, profile: "inventory" },
  { id: "counter", labelKey: "core.counter.title", path: "/counter", icon: ShoppingBasket, profile: "inventory" },
  { id: "new-sale", labelKey: "core.action.new_sale", path: "/sales/new", icon: ShoppingCart, quick: true },
  { id: "new-purchase", labelKey: "core.action.new_purchase", path: "/purchases/new", icon: ShoppingBag, quick: true },
  {
    id: "receive",
    labelKey: "core.action.receive",
    path: "/money?new=receipt",
    icon: BadgeDollarSign,
    quick: true,
    quickEntry: QuickReceipt,
  },
  {
    id: "pay",
    labelKey: "core.action.pay",
    path: "/money?new=payment",
    icon: HandCoins,
    quick: true,
    quickEntry: QuickPayment,
  },
  {
    id: "new-contact",
    labelKey: "core.action.new_contact",
    path: "/contacts?new=1",
    icon: UserPlus,
    quick: true,
    quickEntry: QuickContact,
  },
  {
    id: "new-item",
    labelKey: "core.action.new_item",
    path: "/items?new=1",
    icon: Package,
    quick: true,
    quickEntry: QuickItem,
  },
  {
    id: "new-journal",
    labelKey: "core.action.new_journal",
    path: "/journal/new",
    icon: FileSpreadsheet,
    quick: true,
    quickEntry: QuickJournal,
  },
  { id: "count-cash", labelKey: "core.action.count_cash", path: "/cash-count", icon: Coins },
  { id: "stock-count", labelKey: "core.action.stock_count", path: "/stock/count", icon: ClipboardList },
  { id: "close-day", labelKey: "core.action.close_day", path: "/close", icon: CalendarCheck },
  { id: "pos", labelKey: "core.paylink.pos_title", path: "/pos", icon: CreditCard },
  { id: "credit-pay", labelKey: "core.paylink.credit_title", path: "/credit-pay", icon: Landmark },
  { id: "pos-settlement", labelKey: "core.pos.settle_title", path: "/pos-settlement", icon: Receipt },
  { id: "club", labelKey: "core.club.title", path: "/club", icon: BadgeDollarSign },
  { id: "account-review", labelKey: "core.review.title", path: "/account-review", icon: ClipboardCheck },
  { id: "calendar", labelKey: "core.calendar.title", path: "/calendar", icon: CalendarDays },
  { id: "barcode-manager", labelKey: "core.barcode.title", path: "/barcode-manager", icon: ScanBarcode },
  { id: "webcam", labelKey: "core.webcam.title", path: "/webcam", icon: Camera },
  { id: "widgets-reset", labelKey: "core.widgets.reset", path: "/widgets-reset", icon: LayoutDashboard },
  { id: "currency-rates", labelKey: "core.home.rates", path: "/currency-rates", icon: Coins },
];

/** Edition 1, general accounting: always on. */
export const coreModule: UiModule = {
  id: "core",
  overlay: SmartLayer,
  headerSlot: ShopHeader,
  bannerSlot: YearBanner,
  useMetalPrice,
  labelKey: "core.module.name",
  descriptionKey: "core.module.description",
  nav,
  profiles: [generalProfile, inventoryProfile],
  routes,
  reports,
  commands,
  settingsPages: [
    {
      id: "pos-terminals",
      titleKey: "core.pos.terminals_title",
      descriptionKey: "core.pos.terminals_hint",
      icon: CreditCard,
      order: 55,
      component: PosTerminalsPage,
    },
  ],
};
export {
  accountUnits,
  CurrencyChip,
  CurrencyPicker,
  FxRateBlock,
  RatePanel,
  useRateService,
  useRatePrefs,
  rateAge,
  staleMsFromDays,
  isStaleMarketRate,
  NO_FX,
  type FxState,
  useDocCurrencies,
} from "./fx";
export { DrCrFooter, drCrDiff } from "./drcr-footer";
export { walkFormEnter } from "./ui";
export { baseEquivalent, parseRate } from "./fx-math";
