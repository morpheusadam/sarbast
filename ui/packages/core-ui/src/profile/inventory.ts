import type { EditionProfile, MenuNode } from "@sarbast/sdk";
import {
  ArrowLeftRight,
  Bell,
  BellRing,
  Building2,
  CalendarRange,
  Coins,
  DatabaseBackup,
  Hash,
  KeyRound,
  Landmark,
  Palette,
  Printer,
  RefreshCw,
  Scale,
  Settings,
  Tags,
  Truck,
  Users,
  Warehouse,
} from "lucide-react";
import { cmd, rep, route, section } from "./nodes";

/** A row under the name the old program gave it. */
const named = (node: MenuNode, name: string): MenuNode => ({ ...node, labelKey: `core.shopmenu.${name}` });

/**
 * Sales & inventory (فروش و انبار): the shop edition. Its menu is the one shop owners know from their old
 * program, row for row; nothing is added to it. The other screens stay reachable through Ctrl+K and the
 * pages that lead to them. Its id stays `inventory`, so companies set up before the edition grew keep opening.
 */
export const inventoryProfile: EditionProfile = {
  id: "inventory",
  labelKey: "core.edition.inventory",
  descriptionKey: "core.edition.inventory_hint",
  // the simple shop's top bar holds only what the old program's did
  plainTopbar: () => localStorage.getItem("sarbast.shop.screens") !== "full",
  messageOverrides: {
    "core.nav.opening": "core.shop.opening.title",
    "core.stockcount.post": "core.shop.count.post",
    "core.stockcount.description": "core.shop.count.hint",
  },
  menu: [
    section("overview", "core.shopmenu.main", [
      route("home", "/", "core.nav.dashboard"),
      { ...named(route("companies", "/settings/companies"), "companies"), icon: Building2 },
    ]),
    section("items", "core.shopmenu.goods", [
      named(route("items", "/items"), "items"),
      { ...route("warehouses", "/warehouses"), icon: Warehouse },
      named(route("stock", "/stock"), "stock"),
      { ...named(route("movements", "/movements"), "movements"), icon: ArrowLeftRight },
    ]),
    section("operations", "core.menu.operations", [
      named(route("contacts", "/contacts"), "customers"),
      { ...named(route("sales", "/sales"), "invoices"), also: ["/purchases"] },
      route("money", "/money"),
      named(route("expenses", "/expenses"), "expenses"),
      { ...named(route("banks", "/banks"), "banks"), icon: Landmark },
      named(route("documents", "/journal"), "documents"),
    ]),
    section("reports", "core.menu.reports", [
      rep("trial_balance"),
      named(route("ledger", "/ledger"), "ledger"),
      named(rep("daybook"), "daybook"),
      rep("profit_loss"),
      named(rep("account_balances"), "balances"),
      { ...named(route("debts", "/contacts/debts"), "debts"), icon: Scale },
    ]),
    section("system", "core.nav.settings", [
      { ...named(route("rates", "/settings/rates"), "currencies"), icon: Coins },
      { ...named(route("settings", "/settings"), "general"), icon: Settings },
      { ...route("users", "/settings/users", "core.settings.section.users"), icon: Users },
      { ...route("account", "/settings/account", "core.settings.section.account"), icon: KeyRound },
      { ...route("numbering", "/settings/numbering", "core.settings.section.numbering"), icon: Hash },
      { ...named(route("print", "/settings/print"), "print"), icon: Printer },
      { ...named(route("alerts", "/settings/sms"), "alerts"), icon: Bell },
      { ...route("appearance", "/settings/appearance", "core.settings.section.appearance"), icon: Palette },
      { ...named(route("close", "/close"), "years"), icon: CalendarRange },
      { id: "update", labelKey: "core.shopmenu.update", icon: RefreshCw, target: { kind: "overlay", id: "update" } },
      { ...route("backup", "/settings/backup", "core.settings.section.backup"), icon: DatabaseBackup },
    ]),
  ],
  searchOnly: [
    route("purchases", "/purchases"),
    route("reports", "/reports", "core.menu.all_reports"),
    route("smart", "/smart"),
    route("counter", "/counter"),
    cmd("pos", "core.paylink.pos_title"),
    { ...route("transfers", "/stock/transfers"), icon: ArrowLeftRight },
    route("stock-count", "/stock/count"),
    { ...route("prices", "/prices", "core.price.title"), icon: Tags },
    { ...route("labels", "/labels", "core.label.title"), icon: Printer },
    { ...route("order", "/order", "core.order.title"), icon: Truck },
    cmd("barcode-manager", "core.barcode.title"),
    { ...route("follow-ups", "/contacts/follow-ups", "core.people.follow.title"), icon: BellRing },
    route("portal", "/portal"),
    cmd("club", "core.club.title"),
    route("messages", "/messages"),
    route("cheques", "/cheques"),
    route("instalments", "/instalments"),
    route("bank-rec", "/bank-rec"),
    route("cash-count", "/cash-count"),
    route("all-documents", "/documents", "core.nav.documents"),
    route("accounts", "/accounts"),
    route("opening", "/opening"),
    route("inbox", "/inbox"),
    route("audit", "/audit"),
    route("shop-import", "/shop-import"),
    route("import", "/import"),
    route("import-wizard", "/import-wizard"),
    route("assistant", "/assistant"),
    route("help", "/help"),
  ],
};
