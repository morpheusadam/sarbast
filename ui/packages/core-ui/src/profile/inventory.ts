import type { EditionProfile } from "@sarbast/sdk";
import { cmd, reportGroup, route, section } from "./nodes";

/**
 * Inventory (انبارگردانی): stock first. Items, stock levels and counts, the receipts and issues
 * that move stock, the parties named on those documents and the stock reports. Treasury, the
 * chart of accounts, journals, tax and the financial statements are left out.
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
    section("items", "core.menu.items", [
      route("items", "/items"),
      cmd("new-item", "core.action.new_item"),
      route("stock", "/stock"),
      route("stock-count", "/stock/count"),
    ]),
    section("receipts", "core.menu.receipts", [
      route("purchases", "/purchases"),
      cmd("new-purchase", "core.action.new_purchase"),
    ]),
    section("issues", "core.menu.issues", [route("sales", "/sales"), cmd("new-sale", "core.action.new_sale")]),
    section("parties", "core.menu.parties", [
      route("contacts", "/contacts"),
      cmd("new-contact", "core.action.new_contact"),
    ]),
    section("documents", "core.menu.documents", [route("documents", "/documents"), route("opening", "/opening")]),
    section("reports", "core.menu.reports", [
      route("reports", "/reports", "core.menu.all_reports"),
      reportGroup("stock", ["stock_valuation", "price_archive"]),
      reportGroup("sales", ["sales_by_item", "item_performance", "party_list"]),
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
