/** How the shop's report page is grouped: by the question its owner asks, not by the books. */
export const SHOP_REPORT_GROUPS: Readonly<Record<string, readonly string[]>> = {
  my_sales: [
    "sales_daily",
    "sales_by_item",
    "sales_by_category",
    "sales_by_seller",
    "sales_by_hour",
    "sales_by_weekday",
    "discounts_given",
    "returns",
  ],
  my_goods: [
    "stock_valuation",
    "stock_movement",
    "item_performance",
    "purchases_by_item",
    "purchases_by_supplier",
    "price_archive",
    "sold_without_cost",
  ],
  my_money: [
    "profit_loss",
    "expenses_by_category",
    "daybook",
    "cash_flow",
    "bank_accounts",
    "cheque_status",
    "currency_split",
    "value_dates",
  ],
  my_people: ["sales_by_customer", "unpaid_invoices", "aged_receivables", "party_list"],
  accountant: ["account_balances", "trial_balance", "balance_sheet", "vat"],
};

/** Reports only the shop edition has: hidden from every other edition's report page. */
export const SHOP_ONLY_REPORTS: readonly string[] = [
  "sales_by_category",
  "sales_by_seller",
  "sales_by_hour",
  "sales_by_weekday",
  "discounts_given",
  "returns",
  "purchases_by_item",
  "purchases_by_supplier",
  "sold_without_cost",
  "expenses_by_category",
  "unpaid_invoices",
  "account_balances",
  "stock_movement",
];
