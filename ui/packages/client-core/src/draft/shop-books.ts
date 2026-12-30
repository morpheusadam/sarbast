/** Draft contract of the shop's simple pages: number previews, the balances of its banks, the short profit page. */
import type { AccountType } from "./core";
import type { CapabilitySpec, IsoDate, Money } from "./index";

export type NumberKind =
  | "item"
  | "warehouse"
  | "party"
  | "sale"
  | "purchase"
  /** Money received; `payment` is money paid out, the two are numbered apart. */
  | "receipt"
  | "payment"
  | "expense"
  | "move"
  | "bank"
  | "journal";

/** One active box or bank over a period, in its own currency; `opening` is before `from`, zero without one. */
export interface BankReportRow {
  id: string;
  code: string;
  name: string;
  class: AccountType;
  currency: string;
  opening: Money;
  debit: Money;
  credit: Money;
  balance: Money;
}

export type SimpleProfitKey =
  | "sales"
  /** For information: goods that went into stock; not part of `net`. */
  | "purchases_in"
  | "cogs"
  | "purchases_no_stock"
  | "expenses"
  | "fx"
  /** Income that is not a sale; the row is only there when there is some. */
  | "other_income"
  | "net";

export interface SimpleProfit {
  /** The base currency, then the shop's second one when every amount has a rate. */
  currencies: string[];
  /** `amounts` follow `currencies`. */
  rows: { key: SimpleProfitKey; amounts: Money[] }[];
  /** A sale had goods with no known cost: `cogs` is too low and `net` cannot be trusted. */
  missing_cost: boolean;
}

export interface ShopBooksTable {
  /** A preview: the number is only taken when the document is saved. */
  "core.shop.next_number": CapabilitySpec<{ kind: NumberKind }, { number: string }>;
  "core.shop.bank_report": CapabilitySpec<{ from?: IsoDate; to?: IsoDate }, { rows: BankReportRow[] }>;
  "core.shop.profit_simple": CapabilitySpec<{ from: IsoDate; to: IsoDate }, SimpleProfit>;
}
