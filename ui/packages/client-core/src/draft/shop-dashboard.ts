import type { DecStr, IsoDate, Money } from "./index";

/**
 * The home of the Sales & Inventory edition (`core.dashboard.shop`). A block the caller may not see is left out.
 * Money of another currency is never added to the base one: it is listed beside it as `foreign`.
 */
export interface ShopDashboardInput {
  from?: IsoDate;
  to?: IsoDate;
  /** The earlier period of the same length the tiles compare with. */
  prev_from?: IsoDate;
  prev_to?: IsoDate;
  /** Which months the monthly figures are counted in. */
  calendar?: "jalali" | "gregorian";
}

export interface ShopFigure {
  amount: Money;
  prev: Money;
  /** One value per day, the last 14 days, oldest first. */
  spark?: Money[];
}

export interface ShopSide {
  sales?: Money;
  expenses?: Money;
  /** Gross profit less expenses. */
  profit?: Money;
}

export interface ShopDue {
  count: number;
  amount: Money;
}

export interface ShopDebts extends ShopDue {
  foreign: Money[];
  rows: { party_id: string; name: string; amount: Money; days: number }[];
}

export type ShopChequeSide = Record<"overdue" | "today" | "week", ShopDue>;

export type ShopStatus = "draft" | "unpaid" | "partial" | "paid" | "overdue" | "void";

export interface ShopDashboard {
  today: IsoDate;
  unit: string;
  can: { sales: boolean; cost: boolean; money: boolean; stock: boolean };
  counts: { invoices?: number; customers?: number; items?: number; warehouses?: number; accounts?: number };
  sales?: ShopFigure & { today: Money; count: number; foreign: Money[] };
  received?: ShopFigure & { methods: { method: string; amount: Money }[]; foreign: Money[] };
  /** `start` is the balance before the period. */
  cash?: { amount: Money; start: Money; foreign: Money[]; spark: Money[] };
  profit?: ShopFigure & { margin_pct: DecStr; missing_cost: boolean };
  expenses?: ShopFigure;
  cheques?: { received: ShopChequeSide; issued: ShopChequeSide };
  debts?: ShopDebts;
  bills?: ShopDebts;
  low_stock?: { count: number; rows: { item_id: string; name: string; on_hand: DecStr; reorder: DecStr }[] };
  series?: { by: "day" | "month"; rows: { from: IsoDate; to: IsoDate; sales?: Money; profit?: Money }[] };
  outlook?: { start: Money; days: { date: IsoDate; in: Money; out: Money; balance: Money }[] };
  best?: { item_id: string; name: string; qty: DecStr; amount: Money }[];
  stock?: {
    total: Money;
    foreign: Money[];
    rows: { warehouse_id: string; name: string; items: number; value: Money }[];
  };
  month?: { from: IsoDate; last_from: IsoDate; last_to: IsoDate; this: ShopSide; last: ShopSide };
  months?: (ShopSide & { from: IsoDate; to: IsoDate })[];
  statuses?: Record<ShopStatus, number>;
  /** What all customers owe the shop, netted per contact and currency (who may see sales). */
  receivable?: { amount: Money; foreign: Money[] };
  /** What the shop owes all suppliers (who may see money). */
  payable?: { amount: Money; foreign: Money[] };
  /** Money into and out of cash and bank per month, oldest first; transfers and openings left out. */
  flow?: { from: IsoDate; to: IsoDate; in: Money; out: Money }[];
  /** The newest company rate of the dollar (base units for one dollar); null in books kept in dollars. */
  usd_rate?: { rate: DecStr | null; date: IsoDate | null } | null;
}
