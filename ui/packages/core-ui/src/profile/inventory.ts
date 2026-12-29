import type { EditionProfile } from "@sarbast/sdk";
import { ArrowLeftRight, Printer, Tags, Truck, Warehouse } from "lucide-react";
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
  menu: [
    section("overview", "shell.nav.group.overview", [
      route("home", "/"),
      route("dashboard", "/dashboard"),
      route("inbox", "/inbox"),
    ]),
    section("sales", "core.menu.sales", [
      route("sales", "/sales"),
      cmd("new-sale", "core.action.new_sale"),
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
      cmd("new-contact", "core.action.new_contact"),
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
      reportGroup("sales", ["sales_daily", "sales_by_item", "sales_by_customer", "item_performance", "party_list"]),
      reportGroup("stock", ["stock_valuation", "stock_movement", "price_archive"]),
      reportGroup("financial", [
        "profit_loss",
        "balance_sheet",
        "trial_balance",
        "daybook",
        "vat",
        "cash_flow",
        "aged_receivables",
        "bank_accounts",
        "cheque_status",
      ]),
    ]),
    section("system", "shell.nav.group.system", [
      route("settings", "/settings"),
      route("audit", "/audit"),
      route("import", "/import"),
      route("import-wizard", "/import-wizard"),
      route("help", "/help"),
    ]),
  ],
};
