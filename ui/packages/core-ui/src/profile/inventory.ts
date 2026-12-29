import type { EditionProfile } from "@sarbast/sdk";
import { ArrowLeftRight, BellRing, Printer, Scale, Tags, Truck, Warehouse } from "lucide-react";
import { SHOP_REPORT_GROUPS } from "../shop-reports";
import { cmd, reportGroup, route, section } from "./nodes";

/**
 * Sales & inventory (فروش و انبار): the shop edition. Selling, buying, goods and warehouses first,
 * then the money, the parties, the books behind them and every report. Its id stays `inventory`, so
 * companies set up before the edition grew keep opening.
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
    section("overview", "shell.nav.group.overview", [
      route("home", "/"),
      route("inbox", "/inbox"),
      route("smart", "/smart"),
    ]),
    section("sales", "core.menu.sales", [
      route("sales", "/sales"),
      cmd("new-sale", "core.action.new_sale"),
      route("counter", "/counter"),
      cmd("pos", "core.paylink.pos_title"),
    ]),
    section("purchases", "core.menu.purchases", [
      route("purchases", "/purchases"),
      cmd("new-purchase", "core.action.new_purchase"),
      route("expenses", "/expenses"),
    ]),
    section("items", "core.menu.items", [
      route("items", "/items"),
      cmd("new-item", "core.action.new_item"),
      route("stock", "/stock"),
      { ...route("transfers", "/stock/transfers"), icon: ArrowLeftRight },
      route("stock-count", "/stock/count"),
      { ...route("warehouses", "/warehouses"), icon: Warehouse },
      { ...route("prices", "/prices", "core.price.title"), icon: Tags },
      { ...route("labels", "/labels", "core.label.title"), icon: Printer },
      { ...route("order", "/order", "core.order.title"), icon: Truck },
      cmd("barcode-manager", "core.barcode.title"),
    ]),
    section("parties", "core.menu.parties", [
      route("contacts", "/contacts"),
      { ...route("debts", "/contacts/debts", "core.people.debts.title"), icon: Scale },
      { ...route("follow-ups", "/contacts/follow-ups", "core.people.follow.title"), icon: BellRing },
      cmd("new-contact", "core.action.new_contact"),
      route("portal", "/portal"),
      cmd("club", "core.club.title"),
      route("messages", "/messages"),
    ]),
    section("treasury", "core.menu.treasury", [
      route("money", "/money"),
      cmd("receive", "core.action.receive"),
      cmd("pay", "core.action.pay"),
      route("cheques", "/cheques"),
      route("instalments", "/instalments"),
      route("bank-rec", "/bank-rec"),
      route("cash-count", "/cash-count"),
    ]),
    section("accounting", "shell.nav.group.accounting", [
      route("documents", "/documents"),
      route("journal", "/journal"),
      route("accounts", "/accounts"),
      route("ledger", "/ledger"),
      route("opening", "/opening"),
      route("close", "/close"),
    ]),
    section("reports", "core.menu.reports", [
      route("reports", "/reports", "core.menu.all_reports"),
      ...Object.entries(SHOP_REPORT_GROUPS).map(([group, ids]) => reportGroup(group, [...ids])),
    ]),
    section("system", "shell.nav.group.system", [
      route("settings", "/settings"),
      route("audit", "/audit"),
      route("shop-import", "/shop-import"),
      route("import", "/import"),
      route("import-wizard", "/import-wizard"),
      route("assistant", "/assistant"),
      route("help", "/help"),
    ]),
  ],
};
