/**
 * Every report id the UI uses (`core.report.run` input `id`) mapped to the backend capability that
 * will serve it. The area packages implement the capabilities; until then the call answers
 * `not_implemented`. Ids are `sb_<area>.report.<key>`.
 */
export type ReportArea = "ledger" | "trade" | "stock" | "money" | "gold";

export interface ReportRoute {
  area: ReportArea;
  capability: string;
}

function route(area: ReportArea, key: string): ReportRoute {
  return { area, capability: `sb_${area}.report.${key}` };
}

export const REPORT_ROUTES: Readonly<Record<string, ReportRoute>> = {
  // core reports
  trial_balance: route("ledger", "trial_balance"),
  profit_loss: route("ledger", "profit_loss"),
  balance_sheet: route("ledger", "balance_sheet"),
  cash_flow: route("ledger", "cash_flow"),
  aged_receivables: route("trade", "aged_receivables"),
  sales_daily: route("trade", "sales_daily"),
  sales_by_item: route("trade", "sales_by_item"),
  sales_by_customer: route("trade", "sales_by_customer"),
  stock_valuation: route("stock", "stock_valuation"),
  stock_movement: route("stock", "stock_movement"),
  // gold reports
  gold_stock_by_karat: route("gold", "stock_by_karat"),
  gold_rate_history: route("gold", "rate_history"),
  gold_unfixed: route("gold", "unfixed"),
  daybook: route("ledger", "daybook"),
  account_balances: route("ledger", "account_balances"),
  expenses_by_category: route("ledger", "expenses_by_category"),
  purchases_by_supplier: route("trade", "purchases_by_supplier"),
  purchases_by_item: route("trade", "purchases_by_item"),
  sales_by_category: route("trade", "sales_by_category"),
  sales_by_seller: route("trade", "sales_by_seller"),
  sales_by_hour: route("trade", "sales_by_hour"),
  sales_by_weekday: route("trade", "sales_by_weekday"),
  unpaid_invoices: route("trade", "unpaid_invoices"),
  discounts_given: route("trade", "discounts_given"),
  returns: route("trade", "returns"),
  sold_without_cost: route("trade", "sold_without_cost"),
  vat: route("trade", "vat"),
  party_list: route("trade", "party_list"),
  item_performance: route("trade", "item_performance"),
  price_archive: route("trade", "price_archive"),
  bank_accounts: route("trade", "bank_accounts"),
  value_dates: route("trade", "value_dates"),
  cheque_status: route("trade", "cheque_status"),
  currency_split: route("trade", "currency_split"),
  gold_tag_profit: route("gold", "tag_profit"),
  gold_melted: route("gold", "melted"),
  gold_made_turnover: route("gold", "made_turnover"),
  gold_made_stones: route("gold", "made_stones"),
  gold_melted_profit: route("gold", "melted_profit"),
  gold_position_cost: route("gold", "position_cost"),
  gold_coin_count: route("gold", "coin_count"),
  gold_conditional: route("gold", "conditional"),
  gold_party_balances: route("gold", "party_balances"),
};

export function reportRoute(id: string): ReportRoute | undefined {
  return Object.hasOwn(REPORT_ROUTES, id) ? REPORT_ROUTES[id] : undefined;
}
