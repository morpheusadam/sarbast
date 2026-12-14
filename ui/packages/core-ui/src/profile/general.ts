import type { EditionProfile } from "@sarbast/sdk";
import { FileText } from "lucide-react";
import { cmd, reportGroup, route, section } from "./nodes";

/**
 * General accounting: the full core menu, grouped the way a bookkeeper works. Every core screen,
 * quick action and report appears exactly once; no gold item (the gold module owns those).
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
    section("sales", "core.menu.sales", [
      route("sales", "/sales"),
      cmd("new-sale", "core.action.new_sale"),
      route("instalments", "/instalments"),
      cmd("club", "core.club.title"),
      { id: "tax-portal", labelKey: "core.einvoice.title", icon: FileText, target: { kind: "route", path: "/tax-portal" } },
    ]),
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
      route("transfer-reading", "/transfer-reading"),
      route("bank-rec", "/bank-rec"),
      route("cash-count", "/cash-count"),
      cmd("pos", "core.paylink.pos_title"),
      cmd("credit-pay", "core.paylink.credit_title"),
    ]),
    section("parties", "core.menu.parties", [
      route("contacts", "/contacts"),
      cmd("new-contact", "core.action.new_contact"),
      route("messages", "/messages"),
    ]),
    section("items", "core.menu.items", [
      route("items", "/items"),
      cmd("new-item", "core.action.new_item"),
      route("stock", "/stock"),
      route("stock-count", "/stock/count"),
    ]),
    section("accounting", "shell.nav.group.accounting", [
      route("documents", "/documents"),
      route("journal", "/journal"),
      cmd("new-journal", "core.action.new_journal"),
      route("accounts", "/accounts"),
      route("ledger", "/ledger"),
      route("opening", "/opening"),
      route("close", "/close"),
      cmd("account-review", "core.review.title"),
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
        "currency_split",
        "value_dates",
      ]),
      reportGroup("sales", ["sales_daily", "sales_by_item", "sales_by_customer", "party_list", "item_performance"]),
      reportGroup("stock", ["price_archive", "stock_valuation"]),
    ]),
    section("system", "shell.nav.group.system", [
      route("settings", "/settings"),
      route("audit", "/audit"),
      route("import", "/import"),
      route("developer", "/developer"),
      route("help", "/help"),
      cmd("calendar", "core.calendar.title"),
      cmd("barcode-manager", "core.barcode.title"),
      cmd("webcam", "core.webcam.title"),
      cmd("currency-rates", "core.home.rates"),
      cmd("widgets-reset", "core.widgets.reset"),
    ]),
  ],
};
