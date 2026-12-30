/** Draft contract of the shop's goods: lists a page at a time, the card, prices, labels, ordering. */
import type { CapabilitySpec, DecStr, IsoDate, Money } from "./index";
import type { Item } from "./core";

/** An item as the shop's lists carry it: with its small picture and, for a customer, their price. */
export type ShopItem = Item & { picture: string; party_price?: Money | null };

export interface ItemQuery {
  search?: string;
  category?: string;
  stock?: "low" | "out" | "in";
  visibility?: "active" | "hidden" | "all";
  sort?: "name" | "code" | "stock" | "price" | "newest";
  page?: number;
  page_size?: number;
  party_id?: string;
  /** A search box: skip the low-stock count and the categories (they come back empty). */
  rows_only?: boolean;
  /** Only these items, all of them at once. */
  ids?: readonly string[];
}

export interface ItemTrade {
  invoice_id: string;
  kind: "sale" | "purchase" | "sale_return" | "purchase_return";
  number: string;
  date: IsoDate;
  party_name: string;
  qty: DecStr;
  price: Money;
}

export type PriceList = "retail" | "wholesale" | "colleague";

export type ItemCard = ShopItem & {
  last_buy: ItemTrade | null;
  last_sale: ItemTrade | null;
  invoices: ItemTrade[];
  stock: { warehouse_id: string; warehouse_name: string; on_hand: DecStr }[];
  buyers: { party_id: string; name: string; qty: DecStr; date: IsoDate }[];
  price_history: { list: PriceList; old: Money | null; new: Money | null; date: IsoDate }[];
};

export interface JournalQuery {
  item_id?: string;
  warehouse_id?: string;
  from?: IsoDate;
  to?: IsoDate;
  kind?: "in" | "out" | "adjust" | "transfer";
  page?: number;
  page_size?: number;
}

export interface JournalRow {
  id: string;
  date: IsoDate;
  item_id: string;
  item_name: string;
  warehouse_id: string;
  warehouse_name: string;
  doc_no: string;
  source: string;
  /** What was typed on a manual receipt or issue; empty = none. */
  note?: string;
  /** Empty when the movement comes from something other than an invoice. */
  invoice_id: string;
  invoice_kind: string;
  kind: "in" | "out" | "adjust" | "transfer";
  qty: DecStr;
  /** Null for a user who does not see costs. */
  unit_cost: Money | null;
  value: Money | null;
  user: string;
  /** Stock after the movement; only when one item is asked for. */
  balance: DecStr | null;
}

/** One movement by itself. */
export type StockMovement = JournalRow & {
  item_code: string;
  invoice_number: string;
  /** What was counted; null unless `kind` is `adjust`. */
  counted: DecStr | null;
};

export interface PriceSettings {
  second_name: string;
  third_name: string;
  delivery_days: number;
  cover_days: number;
}

export interface BulkPriceInput {
  search?: string;
  category?: string;
  list: PriceList;
  from: PriceList | "cost";
  mode: "percent" | "amount";
  value: string;
  /** Step the new price is rounded to, in minor units. */
  round: string;
  apply?: boolean;
}

export interface BulkPriceResult {
  rows: { id: string; code: string; name: string; old: Money | null; new: Money }[];
  changed: number;
  skipped: number;
  batch: string;
}

export interface OrderRow {
  item_id: string;
  code: string;
  name: string;
  unit: Item["unit"];
  unit_label: string;
  on_hand: DecStr;
  minimum: DecStr;
  sold: DecStr;
  daily: DecStr;
  /** The suggestion comes from the sales; otherwise from the minimum. */
  by_sales: boolean;
  suggested: DecStr;
  supplier_id: string;
  supplier_name: string;
  last_price: Money | null;
}

export interface IdleRow {
  item_id: string;
  code: string;
  name: string;
  on_hand: DecStr;
  value: Money | null;
  last_sale: IsoDate | null;
}

type None = Record<string, never>;
type Ok = { ok: boolean };

export interface ShopStockTable {
  "core.item.query": CapabilitySpec<ItemQuery, { rows: ShopItem[]; total: number; low: number; categories: string[] }>;
  "core.item.get": CapabilitySpec<{ id: string }, ItemCard>;
  "core.item.picture": CapabilitySpec<{ id: string }, { picture: string }>;
  "core.item.delete": CapabilitySpec<{ id: string }, Ok>;
  "core.stock.journal": CapabilitySpec<JournalQuery, { rows: JournalRow[]; total: number }>;
  "core.stock.move_get": CapabilitySpec<{ id: string }, StockMovement>;
  "core.warehouse.goods": CapabilitySpec<
    { id: string; search?: string; page?: number; page_size?: number },
    { rows: ShopItem[]; total: number; value: Money | null }
  >;
  "core.warehouse.delete": CapabilitySpec<{ id: string }, Ok>;
  "core.barcode.assign": CapabilitySpec<{ ids: string[] }, { assigned: number }>;
  "core.price.settings_get": CapabilitySpec<None, PriceSettings>;
  "core.price.settings_save": CapabilitySpec<Partial<PriceSettings>, Ok>;
  "core.price.levels": CapabilitySpec<None, { party_id: string; level: PriceList }[]>;
  "core.price.level_set": CapabilitySpec<{ party_id: string; level: PriceList }, Ok>;
  "core.price.bulk": CapabilitySpec<BulkPriceInput, BulkPriceResult>;
  "core.price.batches": CapabilitySpec<None, { batch: string; list: PriceList; count: number; date: IsoDate }[]>;
  "core.price.undo": CapabilitySpec<{ batch: string }, { restored: number; kept: number }>;
  "core.reorder.suggest": CapabilitySpec<
    None,
    { rows: OrderRow[]; delivery_days: number; cover_days: number; window_days: number }
  >;
  "core.reorder.idle": CapabilitySpec<
    { days?: number },
    { rows: IdleRow[]; total: Money | null; count: number; days: number }
  >;
}
