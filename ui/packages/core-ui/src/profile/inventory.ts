import type { EditionProfile, MenuNode } from "@sarbast/sdk";
import { ArrowLeftRight, BellRing, Coins, DatabaseBackup, Printer, Scale, Tags, Truck, Warehouse } from "lucide-react";
import { cmd, rep, route, section } from "./nodes";

/** A group of the "More" part: folded until the person opens it. */
const folded = (id: string, labelKey: string, children: MenuNode[]): MenuNode => ({
  ...section(id, labelKey, children),
  startsClosed: true,
});

/**
 * Sales & inventory (فروش و انبار): the shop edition. The open part is the short menu shop owners know
 * from their old program: goods, daily work, six reports, settings. Everything else waits folded under
 * "More", and every other report is on the reports page. Its id stays `inventory`, so companies set up
 * before the edition grew keep opening.
 */
export const inventoryProfile: EditionProfile = {
  id: "inventory",
  labelKey: "core.edition.inventory",
  descriptionKey: "core.edition.inventory_hint",
  messageOverrides: {
    "core.nav.opening": "core.shop.opening.title",
    "core.stockcount.post": "core.shop.count.post",
    "core.stockcount.description": "core.shop.count.hint",
  },
  menu: [
    section("overview", "shell.nav.group.overview", [route("home", "/", "core.nav.dashboard")]),
    section("items", "core.menu.items", [
      route("items", "/items"),
      { ...route("warehouses", "/warehouses"), icon: Warehouse },
      route("stock", "/stock"),
      rep("stock_movement"),
    ]),
    section("operations", "core.menu.operations", [
      route("contacts", "/contacts"),
      route("sales", "/sales"),
      route("purchases", "/purchases"),
      route("money", "/money"),
      route("expenses", "/expenses"),
      route("documents", "/documents"),
    ]),
    section("reports", "core.menu.reports", [
      rep("trial_balance"),
      route("ledger", "/ledger"),
      rep("daybook"),
      rep("profit_loss"),
      rep("account_balances"),
      { ...route("debts", "/contacts/debts", "core.people.debts.title"), icon: Scale },
      route("reports", "/reports", "core.menu.all_reports"),
    ]),
    section("system", "core.nav.settings", [
      { ...route("rates", "/settings/rates", "core.settings.section.rates"), icon: Coins },
      route("settings", "/settings"),
      { ...route("print", "/settings/print", "core.settings.section.print"), icon: Printer },
      route("close", "/close"),
      { ...route("backup", "/settings/backup", "core.settings.section.backup"), icon: DatabaseBackup },
    ]),
    folded("more", "shell.nav.more", [
      folded("more-sales", "core.menu.sales", [
        route("smart", "/smart"),
        route("counter", "/counter"),
        cmd("pos", "core.paylink.pos_title"),
      ]),
      folded("more-items", "core.menu.items", [
        { ...route("transfers", "/stock/transfers"), icon: ArrowLeftRight },
        route("stock-count", "/stock/count"),
        { ...route("prices", "/prices", "core.price.title"), icon: Tags },
        { ...route("labels", "/labels", "core.label.title"), icon: Printer },
        { ...route("order", "/order", "core.order.title"), icon: Truck },
        cmd("barcode-manager", "core.barcode.title"),
      ]),
      folded("more-parties", "core.menu.parties", [
        { ...route("follow-ups", "/contacts/follow-ups", "core.people.follow.title"), icon: BellRing },
        route("portal", "/portal"),
        cmd("club", "core.club.title"),
        route("messages", "/messages"),
      ]),
      folded("more-treasury", "core.menu.treasury", [
        route("cheques", "/cheques"),
        route("instalments", "/instalments"),
        route("bank-rec", "/bank-rec"),
        route("cash-count", "/cash-count"),
      ]),
      folded("more-accounting", "shell.nav.group.accounting", [
        route("journal", "/journal"),
        route("accounts", "/accounts"),
        route("opening", "/opening"),
      ]),
      folded("more-system", "shell.nav.group.system", [
        route("inbox", "/inbox"),
        route("audit", "/audit"),
        route("shop-import", "/shop-import"),
        route("import", "/import"),
        route("import-wizard", "/import-wizard"),
        route("assistant", "/assistant"),
        route("help", "/help"),
      ]),
    ]),
  ],
};
