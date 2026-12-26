import type { MenuNode, QuickMenuItem } from "@sarbast/sdk";
import {
  BarChart3,
  Calculator,
  CircleHelp,
  FileText,
  FolderOpen,
  Keyboard,
  LayoutDashboard,
  Pencil,
  Search,
  Sparkles,
  Tag as TagIcon,
  Wrench,
} from "lucide-react";

type Icon = NonNullable<MenuNode["icon"]>;
type OverlayId = "palette" | "assistant" | "calculator" | "help" | "about" | "whats-new" | "update";

/*
 * The gold edition's menu, in Tahesab's order and wording (Plan/Specs/Gold-Menu-Map.md, gold-menu.json).
 * Node ids are the stable English ids of that map; captions are the `gold.menu.*` messages (fa = the
 * Tahesab caption). A route leaf takes its icon from the module nav item with the same path; the others
 * carry the icon of their menu group. Core screens are targeted by plain route paths (gold-ui never
 * imports core-ui). A `gap` is a Tahesab entry Sarbast has no screen for yet: kept in the tree, hidden.
 */
const group = (id: string, labelKey: string, children: MenuNode[]): MenuNode => ({ id, labelKey, children });
const route = (
  id: string,
  labelKey: string,
  path: string,
  icon?: Icon,
  search?: Readonly<Record<string, string>>,
): MenuNode => ({
  id,
  labelKey,
  target: { kind: "route", path, ...(search ? { search } : {}) },
  ...(icon ? { icon } : {}),
});
const report = (
  id: string,
  labelKey: string,
  reportId: string,
  search?: Readonly<Record<string, string>>,
): MenuNode => ({
  id,
  labelKey,
  target: { kind: "report", id: reportId, ...(search ? { search } : {}) },
});
const command = (id: string, labelKey: string, commandId: string): MenuNode => ({
  id,
  labelKey,
  target: { kind: "command", id: commandId },
});
const overlay = (id: string, labelKey: string, overlayId: OverlayId, icon: Icon): MenuNode => ({
  id,
  labelKey,
  icon,
  target: { kind: "overlay", id: overlayId },
});

export const goldMenu: readonly MenuNode[] = [
  group("file", "gold.menu.file", [
    route("file-backup-create", "gold.menu.file_backup_create", "/settings/backup", FolderOpen, { view: "create" }),
    route("file-backup-restore", "gold.menu.file_backup_restore", "/settings/backup", FolderOpen, { view: "restore" }),
    route("file-archive", "gold.menu.file_archive", "/close"),
    route("file-accounting-env", "gold.menu.file_accounting_env", "/settings/companies", FolderOpen),
    group("file-services", "gold.menu.file_services", [
      route("file-services-api", "gold.menu.file_services_api", "/developer", undefined, { view: "api" }),
      overlay("file-services-ai", "gold.menu.file_services_ai", "assistant", Sparkles),
      route("file-services-mobile", "gold.menu.file_services_mobile", "/settings/devices", FolderOpen),
    ]),
    group("file-connections", "gold.menu.file_connections", [
      group("file-sms", "gold.menu.file_sms", [
        route("file-sms-settings", "gold.menu.file_sms_settings", "/messages", undefined, { view: "settings" }),
        route("file-sms-sent", "gold.menu.file_sms_sent", "/messages", undefined, { view: "sent" }),
        route("file-sms-queue", "gold.menu.file_sms_queue", "/messages", undefined, { view: "queue" }),
      ]),
      group("file-rfid", "gold.menu.file_rfid", [
        route("file-rfid-settings", "gold.menu.file_rfid_settings", "/gold/tags", undefined, { view: "rfid-settings" }),
        route("file-rfid-display", "gold.menu.file_rfid_display", "/gold/tags", undefined, { view: "rfid-display" }),
      ]),
      group("file-scale", "gold.menu.file_scale", [
        route("file-scale-settings", "gold.menu.file_scale_settings", "/settings/gold", FolderOpen, {
          view: "scale-settings",
        }),
        route("file-scale-display", "gold.menu.file_scale_display", "/gold/counter"),
        route("file-scale-activate", "gold.menu.file_scale_activate", "/settings/gold", FolderOpen, {
          view: "scale-activate",
        }),
      ]),
      command("file-credit-pay", "gold.menu.file_credit_pay", "credit-pay"),
      command("file-customer-club", "gold.menu.file_customer_club", "club"),
      command("file-webcam", "gold.menu.file_webcam", "webcam"),
      command("file-pos", "gold.menu.file_pos", "pos"),
      route("file-encryption", "gold.menu.file_encryption", "/settings/backup", FolderOpen, { view: "encryption" }),
    ]),
    group("file-user", "gold.menu.file_user", [
      route("file-user-create", "gold.menu.file_user_create", "/settings/users", FolderOpen, { view: "create" }),
      route("file-user-list", "gold.menu.file_user_list", "/settings/users", FolderOpen),
      route("file-user-password", "gold.menu.file_user_password", "/settings/account", FolderOpen),
    ]),
    route("file-wallpaper", "gold.menu.file_wallpaper", "/settings/appearance", FolderOpen, { focus: "wallpaper" }),
    route("file-exit", "gold.menu.file_exit", "/lock", FolderOpen),
  ]),
  group("cash", "gold.menu.cash", [
    report("cash-status", "gold.menu.cash_status", "gold_box_status"),
    report("cash-items", "gold.menu.cash_items", "gold_stock_by_karat"),
    route("cash-opening", "gold.menu.cash_opening", "/opening"),
    route("cash-cleanup", "gold.menu.cash_cleanup", "/gold/closing"),
  ]),
  group("documents", "gold.menu.documents", [
    route("documents-register", "gold.menu.documents_register", "/gold/vouchers"),
    route("documents-list", "gold.menu.documents_list", "/documents"),
    route("documents-commitments", "gold.nav.commitments", "/gold/commitments"),
    route("documents-assay", "gold.menu.documents_assay", "/gold/assay"),
    route("documents-conditional-pending", "gold.menu.documents_conditional_pending", "/gold/assay", undefined, {
      view: "pending",
    }),
    route("documents-conditional-done", "gold.menu.documents_conditional_done", "/gold/assay", undefined, {
      view: "done",
    }),
    route("documents-drafts", "gold.menu.documents_drafts", "/gold/drafts"),
    route("documents-activity-log", "gold.menu.documents_activity_log", "/audit"),
    route("documents-settings", "gold.menu.documents_settings", "/settings/numbering", FileText),
  ]),
  group("changes", "gold.menu.changes", [
    command("changes-add-account", "gold.menu.changes_add_account", "new-contact"),
    route("changes-edit-account", "gold.menu.changes_edit_account", "/contacts", undefined, { do: "edit" }),
    route("changes-delete-account", "gold.menu.changes_delete_account", "/contacts", undefined, { do: "delete" }),
    route("changes-groups", "gold.menu.changes_groups", "/contacts", undefined, { view: "groups" }),
    route("changes-groups-edit", "gold.menu.changes_groups_edit", "/contacts", undefined, { open: "groups" }),
    route("changes-bank-accounts", "gold.menu.changes_bank_accounts", "/accounts", undefined, { view: "bank" }),
    route("changes-boxes", "gold.menu.changes_boxes", "/accounts", undefined, { view: "box" }),
    route("changes-made-goods", "gold.menu.changes_made_goods", "/gold/items"),
    route("changes-coins", "gold.menu.changes_coins", "/gold/coins"),
    route("changes-labs", "gold.menu.changes_labs", "/settings/lists", Pencil, { kind: "lab" }),
    route("changes-banks", "gold.menu.changes_banks", "/settings/lists", Pencil, { kind: "bank" }),
    route("changes-expense-reasons", "gold.menu.changes_expense_reasons", "/settings/lists", Pencil, {
      kind: "expense_reason",
    }),
    route("changes-cities", "gold.menu.changes_cities", "/settings/lists", Pencil, { kind: "city" }),
    route("changes-currencies", "gold.menu.changes_currencies", "/settings/rates", Pencil),
    route("changes-colours", "gold.menu.changes_colours", "/settings/lists", Pencil, { kind: "colour" }),
    route("changes-goods", "gold.menu.changes_goods", "/items"),
    route("changes-stones", "gold.menu.changes_stones", "/gold/stones"),
    route("changes-plating", "gold.menu.changes_plating", "/gold/plating"),
    route("changes-sections-sellers", "gold.menu.changes_sections_sellers", "/settings/lists", Pencil, {
      kind: "section",
    }),
    route("changes-tag-wages", "gold.menu.changes_tag_wages", "/gold/tags", undefined, { view: "wages" }),
    route("changes-doc-descriptions", "gold.menu.changes_doc_descriptions", "/settings/numbering", Pencil, {
      view: "descriptions",
    }),
    route("changes-wage-formula", "gold.menu.changes_wage_formula", "/gold/tags", undefined, { view: "wage-formula" }),
    route("changes-prices", "gold.menu.changes_prices", "/gold/rates"),
  ]),
  group("tags", "gold.menu.tags", [
    route("tags-register", "gold.menu.tags_register", "/gold/tags/new", TagIcon),
    route("tags-register-fast", "gold.menu.tags_register_fast", "/gold/tags", undefined, { view: "register-fast" }),
    route("tags-quick-search", "gold.menu.tags_quick_search", "/gold/tags", undefined, { view: "quick-search" }),
    route("tags-internal-doc", "gold.menu.tags_internal_doc", "/gold/tags", undefined, { view: "internal-doc" }),
    route("tags-rfid-link", "gold.menu.tags_rfid_link", "/gold/tags", undefined, { view: "rfid-link" }),
    route("tags-print-fast", "gold.menu.tags_print_fast", "/gold/tags", undefined, { view: "print-fast" }),
    command("tags-without-card", "gold.menu.tags_without_card", "gold-tags-without-card"),
    route("tags-base-code", "gold.menu.tags_base_code", "/gold/tags", undefined, { view: "base-code" }),
    route("tags-list", "gold.menu.tags_list", "/gold/tags"),
    route("tags-show-price", "gold.menu.tags_show_price", "/gold/tags", undefined, { view: "show-price" }),
    route("tags-multi-pricing", "gold.menu.tags_multi_pricing", "/gold/tags", undefined, { view: "multi-pricing" }),
    route("tags-control", "gold.menu.tags_control", "/gold/tags", undefined, { view: "control" }),
    command("tags-barcode-manager", "gold.menu.tags_barcode_manager", "barcode-manager"),
    route("tags-group-manager", "gold.menu.tags_group_manager", "/gold/tags", undefined, { view: "group-manager" }),
  ]),
  group("reports", "gold.menu.reports", [
    report("reports-doc-details", "gold.menu.reports_doc_details", "daybook", { view: "details", period: "month" }),
    report("reports-account-balances", "gold.menu.reports_account_balances", "party_list"),
    route("reports-search-doc-no", "gold.menu.reports_search_doc_no", "/documents", undefined, { find: "number" }),
    route("reports-search-serial", "gold.menu.reports_search_serial", "/documents", undefined, { find: "serial" }),
    group("reports-moadian", "gold.menu.reports_moadian", [
      route("reports-moadian-send-all", "gold.menu.reports_moadian_send_all", "/gold/tax", undefined, {
        view: "send_all",
      }),
      route("reports-moadian-send-made", "gold.menu.reports_moadian_send_made", "/gold/tax", undefined, {
        view: "send_made",
      }),
      route("reports-moadian-send-melted", "gold.menu.reports_moadian_send_melted", "/gold/tax", undefined, {
        view: "send_melted",
      }),
      route("reports-moadian-send-coins", "gold.menu.reports_moadian_send_coins", "/gold/tax", undefined, {
        view: "send_coins",
      }),
      route("reports-moadian-status", "gold.menu.reports_moadian_status", "/gold/tax", undefined, { view: "status" }),
      route("reports-moadian-cancelled", "gold.menu.reports_moadian_cancelled", "/gold/tax", undefined, {
        view: "cancelled",
      }),
      route("reports-moadian-sent", "gold.menu.reports_moadian_sent", "/gold/tax", undefined, { view: "sent" }),
    ]),
    report("reports-quarterly", "gold.menu.reports_quarterly", "vat"),
    report("reports-daybook", "gold.menu.reports_daybook", "daybook", { period: "today" }),
    report("reports-made-profit", "gold.menu.reports_made_profit", "gold_tag_profit"),
    report("reports-cheques", "gold.menu.reports_cheques", "cheque_status"),
    report("reports-bank-accounts", "gold.menu.reports_bank_accounts", "bank_accounts"),
    route("reports-timed-docs", "gold.menu.reports_timed_docs", "/instalments"),
    route("reports-management", "gold.menu.reports_management", "/reports", BarChart3),
    report("reports-account-summary", "gold.menu.reports_account_summary", "gold_party_balances"),
    report("reports-made-turnover", "gold.menu.reports_made_turnover", "gold_made_turnover"),
    report("reports-conditional-gold", "gold.menu.reports_conditional_gold", "gold_conditional"),
    report("reports-conditional-answers", "gold.menu.reports_conditional_answers", "gold_conditional", {
      view: "answers",
    }),
    report("reports-price-archive", "gold.menu.reports_price_archive", "price_archive"),
    route("reports-print-settings", "gold.menu.reports_print_settings", "/settings/print", BarChart3),
  ]),
  group("features", "gold.menu.features", [
    overlay("features-search", "gold.menu.features_search", "palette", Search),
    command("features-account-check", "gold.menu.features_account_check", "account-review"),
    route("features-alerts", "gold.menu.features_alerts", "/inbox"),
    route("features-initial-setup", "gold.menu.features_initial_setup", "/settings/company", Wrench),
    route("features-phonebook", "gold.menu.features_phonebook", "/contacts", undefined, { open: "phonebook" }),
    route("features-print-cheque", "gold.menu.features_print_cheque", "/cheques", undefined, { view: "print" }),
    route("features-cheque-average", "gold.menu.features_cheque_average", "/cheques", undefined, { view: "average" }),
    group("features-settings", "gold.menu.features_settings", [
      route("features-emergency-restore", "gold.menu.features_emergency_restore", "/settings/backup", Wrench, {
        view: "emergency",
      }),
      route("features-print-reports", "gold.menu.features_print_reports", "/settings/printprefs", Wrench),
      route("features-prices", "gold.menu.features_prices", "/settings/rates", Wrench, { view: "prices" }),
      route("features-warnings", "gold.menu.features_warnings", "/settings/alertprefs", Wrench),
      route("features-general-settings", "gold.menu.features_general_settings", "/settings/preferences", Wrench),
    ]),
    group("features-extras", "gold.menu.features_extras", [
      overlay("features-calculator", "gold.menu.features_calculator", "calculator", Calculator),
      route("features-import-customers", "gold.menu.features_import_customers", "/import"),
      route("features-import-wizard", "gold.menu.features_import_wizard", "/import-wizard"),
      report("features-export-customers", "gold.menu.features_export_customers", "party_list", { view: "export" }),
    ]),
    overlay("features-menu-shortcuts", "gold.menu.features_menu_shortcuts", "help", Keyboard),
    route("features-online-assay", "gold.menu.features_online_assay", "/gold/assay", undefined, { view: "online" }),
    group("features-language", "gold.menu.features_language", [
      route("features-language-ar", "gold.menu.features_language_ar", "/settings/appearance", Wrench, { lang: "ar" }),
      route("features-language-en", "gold.menu.features_language_en", "/settings/appearance", Wrench, { lang: "en" }),
      route("features-language-fa", "gold.menu.features_language_fa", "/settings/appearance", Wrench, { lang: "fa" }),
      route("features-language-tr", "gold.menu.features_language_tr", "/settings/appearance", Wrench, { lang: "tr" }),
      route("features-language-ckb", "gold.menu.features_language_ckb", "/settings/appearance", Wrench, {
        lang: "ckb",
      }),
    ]),
    command("features-calendar", "gold.menu.features_calendar", "calendar"),
  ]),
  group("widgets", "gold.menu.widgets", [
    route("widgets-prices", "gold.menu.widgets_prices", "/dashboard", LayoutDashboard, { view: "gold-rate" }),
    route("widgets-shortcuts", "gold.menu.widgets_shortcuts", "/dashboard", undefined, { view: "gold-start" }),
    route("widgets-melted-coin-balance", "gold.menu.widgets_melted_coin_balance", "/dashboard", LayoutDashboard, {
      view: "gold-coins",
    }),
    route("widgets-assay", "gold.menu.widgets_assay", "/dashboard", LayoutDashboard, { view: "gold-assay" }),
    route("widgets-appearance", "gold.menu.widgets_appearance", "/settings/appearance", LayoutDashboard, {
      focus: "widgets",
    }),
    command("widgets-currency-rates", "gold.menu.widgets_currency_rates", "currency-rates"),
    command("widgets-reset-layout", "gold.menu.widgets_reset_layout", "widgets-reset"),
  ]),
  group("help", "gold.menu.help", [
    overlay("help-update", "gold.menu.help_update", "update", CircleHelp),
    route("help-bug-report", "gold.menu.help_bug_report", "/help"),
    overlay("help-whats-new", "gold.menu.help_whats_new", "whats-new", CircleHelp),
    route("help-whats-new-api", "gold.menu.help_whats_new_api", "/developer", undefined, { view: "changes" }),
    route("help-diagnostics", "gold.menu.help_diagnostics", "/developer", undefined, { view: "diagnostics" }),
    overlay("help-about", "gold.menu.help_about", "about", CircleHelp),
  ]),
];

/*
 * The short list beside the top menu bar: Tahesab's accounting quick menu (first block = daily entry,
 * second block = status and look-ups). Each row points at a node of `goldMenu` and carries the short
 * Tahesab caption (`gold.quick.*`); rows whose screen is missing are dropped by the shell.
 */
export const goldQuickMenu: readonly QuickMenuItem[] = [
  { node: "cash-opening", labelKey: "gold.quick.opening" },
  { node: "changes-add-account", labelKey: "gold.quick.add_account" },
  { node: "documents-register", labelKey: "gold.quick.register_document" },
  { node: "tags-register", labelKey: "gold.quick.register_tag" },
  { node: "tags-list", labelKey: "gold.quick.tag_list" },
  { node: "reports-account-balances", labelKey: "gold.quick.account_balances" },
  "divider",
  { node: "cash-status", labelKey: "gold.quick.box_status" },
  { node: "cash-items", labelKey: "gold.quick.box_items" },
  { node: "documents-list", labelKey: "gold.quick.documents_summary" },
  { node: "reports-doc-details", labelKey: "gold.quick.documents_detail" },
  { node: "documents-conditional-pending", labelKey: "gold.quick.conditional_assay" },
  { node: "reports-cheques", labelKey: "gold.quick.cheque_bank" },
  { node: "documents-drafts", labelKey: "gold.quick.drafts" },
  { node: "features-search", labelKey: "gold.quick.search" },
];
