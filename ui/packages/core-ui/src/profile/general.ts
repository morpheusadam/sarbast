import type { EditionProfile } from "@sarbast/sdk";
import { cmd, reportGroup, route, section } from "./nodes";

/**
 * General accounting: only the simple bookkeeping a small business needs (sales, purchases, parties,
 * cash and bank, expenses, basic reports, settings). Stock count, warehouse, instalments, loyalty,
 * point of sale, messaging and developer tools are not listed here; their routes stay registered, so a
 * saved link still opens. Gold items belong to the gold module. A company with no chosen profile
 * behaves as general (the shell resolves it).
 */
export const generalProfile: EditionProfile = {
  id: "general",
  labelKey: "core.edition.general",
  descriptionKey: "core.edition.general_hint",
  menu: [
    section("overview", "shell.nav.group.overview", [
      route("home", "/"),
      route("dashboard", "/dashboard"),
      route("inbox", "/inbox"),
    ]),
    section("sales", "core.menu.sales", [route("sales", "/sales"), cmd("new-sale", "core.action.new_sale")]),
    section("purchases", "core.menu.purchases", [
      route("purchases", "/purchases"),
      cmd("new-purchase", "core.action.new_purchase"),
      route("expenses", "/expenses"),
    ]),
    section("treasury", "core.menu.treasury", [
      route("money", "/money"),
      cmd("receive", "core.action.receive"),
      cmd("pay", "core.action.pay"),
      route("cheques", "/cheques"),
      route("bank-rec", "/bank-rec"),
    ]),
    section("parties", "core.menu.parties", [route("contacts", "/contacts")]),
    section("items", "core.menu.items", [route("items", "/items")]),
    section("accounting", "shell.nav.group.accounting", [
      route("documents", "/documents"),
      route("journal", "/journal"),
      route("accounts", "/accounts"),
      route("ledger", "/ledger"),
      route("opening", "/opening"),
    ]),
    section("reports", "core.menu.reports", [
      route("reports", "/reports", "core.menu.all_reports"),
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
      reportGroup("sales", ["sales_daily", "sales_by_item", "sales_by_customer", "party_list"]),
    ]),
    section("system", "shell.nav.group.system", [
      route("settings", "/settings"),
      route("import", "/import"),
      route("import-wizard", "/import-wizard"),
      route("audit", "/audit"),
      route("help", "/help"),
    ]),
  ],
};
