/**
 * DRAFT-CONTRACT (core accounting, v0.1 web UI). Hand-written stand-ins for the
 * types M1 will generate from the server schema. Money is in minor units
 * (Money.minor), quantities and weights are DecStr. User-facing texts that the
 * server produces travel as codes + params; screens translate them.
 */
import type { PortalCapabilities } from "./portal";
import type { CapabilitySpec, DecStr, IntStr, IsoDate, Money } from "./index";
import type { ShopDashboard, ShopDashboardInput } from "./shop-dashboard";
import type { ShopBooksTable } from "./shop-books";
import type { ShopStockTable } from "./shop-stock";

export type DocStatus = "draft" | "posted" | "void";
export type PayStatus = "unpaid" | "partial" | "paid";
export type DocType =
  | "sale"
  | "purchase"
  | "receipt"
  | "payment"
  | "transfer"
  | "journal"
  | "gold_sale"
  | "gold_voucher"
  | "gold";
/** `employee` is staff: the sellers named on sale lines. */
export type PartyKind = "customer" | "supplier" | "both" | "employee" | "other";
export type PayMethod = "cash" | "card" | "transfer" | "cheque" | "other";

export type ListKind =
  | "bank"
  | "city"
  | "expense_reason"
  | "made_name"
  | "colour"
  | "ring_size"
  | "showcase"
  | "lab"
  | "section";
/** Masters of the people forms (not shown in Settings > lists): sections, expense headings, phone book rows, credit-pay settings. */
export type MasterKind = ListKind | "expense_heading" | "phonebook" | "credit_pay";
export type ExpenseKind = "expense" | "income";

export interface ExpenseRow {
  id: string;
  number: string;
  date: IsoDate;
  kind: ExpenseKind;
  reason: string;
  note: string;
  /** The expense or income account, and the cash or bank account that paid or received. */
  account_name: string;
  cash_name: string;
  amount: Money;
  base: Money;
  status: "posted" | "reversed";
}

export interface ExpenseInput {
  kind: ExpenseKind;
  reason: string;
  /** Cash or bank account; leave empty with `party_id` to book it on credit. */
  account_id?: string;
  /** The contact owed (expense) or owing (income) when no box or bank is used. */
  party_id?: string;
  amount_minor: IntStr;
  date?: IsoDate;
  /** Its category; left out: the general expenses account (or other income). */
  ledger_account_id?: string;
  note?: string;
  /** Needed when the cash account is not in the base currency. */
  base_minor?: IntStr;
  /** Currency owed when booked on credit (party_id); absent = the base currency. */
  unit?: string;
  /** The number printed on the receipt or bill. */
  receipt_no?: string;
  /** How it was paid; left out, the box or bank says it. */
  method?: PayMethod;
  /** The goods this cost belongs to. */
  item_id?: string;
  /** Paid every month: offered again as one tap when the next month has none. */
  repeat?: boolean;
  /** The expense this one corrects; it is reversed in the same step. */
  replaces?: string;
}

export interface ShopExpenseRow extends ExpenseRow {
  category_id: string;
  /** The cash box or bank that paid; null when booked on credit. */
  cash_id: string | null;
  party_id: string | null;
  party_name: string;
  receipt_no: string;
  /** "" = booked on credit, nothing was paid yet. */
  method: PayMethod | "";
  item_id: string | null;
  item_name: string;
  repeat: boolean;
  /** Frozen rate of a foreign cost. */
  rate?: string | null;
}

export interface ShopExpenseQuery {
  kind?: ExpenseKind;
  from?: IsoDate;
  to?: IsoDate;
  category_id?: string;
  search?: string;
  /** Start of the current month: monthly costs not entered since then come back in `repeats`. */
  month_from?: IsoDate;
  limit?: number;
  offset?: number;
}

export interface ShopExpensePage {
  rows: ShopExpenseRow[];
  count: number;
  total: Money;
  /** Totals by category of the period, the category filter left aside. */
  categories: { id: string; name: string; count: number; total: Money }[];
  repeats: ShopExpenseRow[];
}

export interface ListItem {
  id: string;
  kind: MasterKind;
  name: string;
  note: string;
}

export interface Occasion {
  id: string;
  name: string;
  day: IsoDate;
  yearly: boolean;
}

export interface NotebookEntry {
  id: string;
  day: IsoDate;
  text: string;
  sms_number: string;
  sms_text: string;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

/** One row of the person search: enough to pick a person without opening the list. */
export interface PartySearchHit {
  id: string;
  code: string;
  name: string;
  kind: PartyKind;
  phone: string;
  roles?: string[];
  active: boolean;
  balance: Money;
  /** When the person last appeared in a posted document; null = never used. */
  last_used_at: string | null;
}
export interface PartySearchInput {
  /** Text typed so far; empty = the most recently used people. */
  q?: string;
  /** Rows wanted (default 20, at most 50). */
  limit?: number;
  kind?: PartyKind | "all";
  staff?: boolean;
  role?: string;
  /** Also search hidden people. */
  all?: boolean;
  /** Always return these people too (keeps the chosen one visible). */
  ids?: string[];
}
export interface Party {
  id: string;
  code: string;
  name: string;
  kind: PartyKind;
  phone: string;
  city: string;
  /** Positive = the party owes us (debit); negative = we owe the party. */
  balance: Money;
  credit_limit: Money | null;
  tax_id: string;
  address: string;
  notes: string;
  /** Extra phone numbers ("" = none). */
  phone2: string;
  phone3: string;
  phone4: string;
  group: string;
  /** Role tags (colleague, wholesaler, lab ...); missing = none. */
  roles?: string[];
  /** False = hidden from lists and pickers. */
  active: boolean;
  created_on: IsoDate;
  has_photo?: boolean;
  /** One cell per currency the party holds, base first (the list only). */
  balances?: Money[];
  /** Id of the contact's RFID card; empty or missing = none. */
  card_id?: string;
  /** Filled profile and CRM values only. */
  profile?: PartyProfile;
}

/** Profile and CRM fields of a contact; every value is text, a missing one is empty. */
export type PartyProfile = Partial<Record<(typeof PROFILE_FIELDS)[number], string>>;

export const PROFILE_FIELDS = [
  "honorific",
  "birth_date",
  "wedding_date",
  "email",
  "postal_code",
  "reg_no",
  "fax",
  "card_no",
  "referrer",
  "how_found",
  "education",
  "satisfaction",
  "discount_percent",
  "category",
  "return_days",
  "doc_start",
  "default_metal",
  "telegram_id",
  "father_name",
  "id_card_no",
  "national_id",
  "spouse_name",
  "spouse_job",
  "spouse_mobile",
  "spouse_birth_date",
  "job",
  "referrer_code",
  "economic_no",
  "address2",
  "notes_more",
  "notes_secret",
  "currency2",
  "open_date",
  "debt_limit_grams",
  "show_karat",
] as const;

/** One row of a contact's call and visit log. */
export interface PartyCall {
  id: string;
  date: IsoDate;
  request: string;
  result: string;
  /** The day the party said they will pay. */
  promised_on?: IsoDate | null;
}

/** The club point balance of a contact with its moves, newest first (TP-025). */
export interface ClubPoints {
  balance: string;
  rows: { id: string; date: IsoDate; points: string; note: string; kind?: ClubKind; source?: string }[];
}
/** Why a ledger row exists: a hand move, points earned on a sale, spent on one, or taken back. */
export type ClubKind = "adjust" | "earn" | "redeem" | "reverse";

/** One club level: reached when a party has earned `min_points` points in all. */
export interface ClubLevel {
  name: string;
  min_points: string;
}
/** The club rule in force: one point per `earn_per` smallest units spent, and the levels. */
export interface ClubRule {
  enabled: boolean;
  earn_per: string;
  /** Smallest money units one point is worth when spent on an invoice (0 = points cannot be spent). */
  redeem_per?: string;
  /** Send a text notice (through the fake provider) when points are earned. */
  notify?: boolean;
  levels: ClubLevel[];
}
export interface ClubStatus {
  enabled: boolean;
  balance: string;
  earned: string;
  level: string | null;
  next_level: string | null;
  next_at: string | null;
}
export interface ClubMember {
  id: string;
  balance: string;
  level: string | null;
}

export type PayKind = "pos" | "credit";
export type PayState = "pending" | "approved" | "declined" | "cancelled";
export type PosState = "pending" | "approved" | "declined" | "timeout" | "cancelled";
/** A card terminal (kartkhan) behind an adapter; only the fake adapter is live (G2). */
export interface PosTerminalRow {
  id: string;
  code: string;
  label: string;
  adapter: string;
  link: "lan" | "serial" | "none";
  host: string;
  port: number;
  serial_port: string;
  terminal_id: string;
  cash_account_id: string | null;
  active: boolean;
  note: string;
}
/** One card charge: pending until the terminal answers; the payment is posted only when approved. */
export interface PosAttempt {
  id: string;
  terminal_id: string | null;
  party_id: string | null;
  invoice_id: string | null;
  date: IsoDate;
  amount: Money;
  state: PosState;
  trace_no: string;
  rrn: string;
  masked_card: string;
  terminal_code: string;
  reason: string;
  payment_id: string | null;
}
export interface PosLogRow {
  id: string;
  attempt_id: string | null;
  terminal_id: string | null;
  event: string;
  state: string;
  detail: string;
}
export interface PosSettlementTerminal {
  terminal_id: string;
  label: string;
  terminal_code: string;
  approved_count: number;
  approved_total: Money;
  declined: number;
  timeout: number;
  cancelled: number;
  pending: number;
  lines: PosAttempt[];
}
export interface PosSettlement {
  date: IsoDate;
  terminals: PosSettlementTerminal[];
  approved_total_minor: string;
  bank_total_minor: string | null;
  difference_minor: string | null;
}
/** A payment provider: a POS device link or a credit-pay brand, behind an adapter. */
export interface PayProvider {
  id: string;
  code: string;
  label: string;
  kind: PayKind;
  adapter: string;
  cash_account_id: string | null;
  device: string;
  fee_bp: number;
  active: boolean;
  note: string;
}
/** One attempt to take a payment through a provider, with its tracking code and slip (TP-067). */
export interface PayTxn {
  id: string;
  provider_id: string | null;
  kind: PayKind;
  party_id: string | null;
  date: IsoDate;
  amount: Money;
  fee: Money;
  state: PayState;
  tracking_code: string;
  slip_ref: string;
  device: string;
  reason: string;
  payment_id: string | null;
  note: string;
}

/** Which saved message text: the balance message or a greeting for a contact date. */
export type SmsKind = "balance" | "birthday" | "wedding" | "special";
export type SmsProviderCode = "kavenegar" | "ippanel" | "smsir" | "melipayamak";
export type SmsEventKey =
  | "invoice"
  | "payment"
  | "due_soon"
  | "overdue"
  | "cheque_due"
  | "instalment_due"
  | "approved"
  | "rejected"
  | "birthday"
  | "otp";

/** The values a message text can name. */
export type SmsWord = "name" | "shop" | "amount" | "number" | "date" | "code";

/** The shop's SMS panel. The key is never sent back, only a hint of it. */
export interface SmsConfig {
  enabled: boolean;
  provider: SmsProviderCode;
  username: string;
  sender: string;
  /** The provider's phonebook new recipients are added to; empty = none. */
  phonebook: string;
  key_hint: string;
  from_hour: number;
  to_hour: number;
  days_before: number;
  /** Switched on and filled in: messages can leave through the panel. */
  ready: boolean;
}

export interface SmsEvent {
  key: SmsEventKey;
  on: boolean;
  /** Empty = `default_body`. */
  body: string;
  default_body: string;
  pattern: string;
  /** The approved pattern's own variable name, pointing at our value. */
  slots: Record<string, SmsWord>;
}

export type SmsOffer = "senders" | "patterns" | "phonebooks";

/** What the shop's account at the provider holds; `offers` says what that provider can list. */
export interface SmsCatalog {
  offers: Record<SmsOffer, boolean>;
  senders: string[];
  patterns: { code: string; title: string; text: string; vars: string[] }[];
  phonebooks: { id: string; name: string }[];
  error: "" | "offline" | "no_answer" | "rejected";
  answer: string;
}

export interface SmsLogRow {
  id: string;
  party_id: string;
  party_name: string;
  phone: string;
  /** `+98…`, empty when the number is not a mobile. */
  international: string;
  body: string;
  status: SmsMessage["status"];
  event: SmsEventKey | "club" | "";
  error: "" | "bad_phone" | "offline" | "no_answer" | "rejected";
  answer: string;
  created_at: string;
  sent_on: string;
  opted_out: boolean;
}

export interface SmsMessage {
  id: string;
  party_id: string;
  party_name: string;
  phone: string;
  body: string;
  status: "queued" | "sending" | "sent" | "failed" | "cancelled";
  created_on: IsoDate;
  sent_on: string;
}

export type EInvoiceStatus = "queued" | "sent" | "accepted" | "rejected" | "cancelled";
export type EInvoiceKind = "original" | "correction" | "cancellation" | "return";

/** Iran e-invoice (Moadian) settings; `available` follows the country profile. */
export interface EInvoiceSettings {
  available: boolean;
  memory_id: string;
  economic_code: string;
  /** The fake gateway answers while this is on; live sending is not available yet. */
  test_mode: boolean;
  /** Names of the secrets that hold the signing key and certificate, never the keys. */
  private_key_ref: string;
  certificate_ref: string;
}

export type EInvoiceEventKind =
  | "queued"
  | "sent"
  | "pending"
  | "accepted"
  | "rejected"
  | "error"
  | "unknown"
  | "cancelled";

export interface EInvoiceEvent {
  event: EInvoiceEventKind;
  reference: string;
  errors: { code: string; message: string }[];
  test_mode: boolean;
  at: string;
}

/** The answer of send / inquire / retry. */
export interface EInvoiceSendResult {
  id: string;
  status: EInvoiceStatus;
  event: EInvoiceEventKind;
  reference: string;
  errors: { code: string; message: string }[];
}

export interface EInvoice {
  id: string;
  invoice_id: string;
  invoice_number: string;
  kind: EInvoiceKind;
  tax_id: string;
  /** The tax id of the accepted invoice a correction, cancellation or return refers to. */
  ref_tax_id: string;
  status: EInvoiceStatus;
  created_on: IsoDate;
  reference: string;
  message: string;
}

/** A sale that still has something to send to the tax portal. */
export interface EInvoiceWaiting {
  invoice_id: string;
  invoice_number: string;
  date: IsoDate;
  total: Money;
  kind: EInvoiceKind;
}

export interface PartyInput {
  name: string;
  kind: PartyKind;
  phone: string;
  city: string;
  credit_limit_minor: IntStr | null;
  tax_id: string;
  address: string;
  notes: string;
  phone2?: string;
  phone3?: string;
  phone4?: string;
  group?: string;
  /** Role tags; absent or empty = none. */
  roles?: string[];
  /** Absent = leave the profile as it is. */
  profile?: PartyProfile;
}

/** True when a posting was refused only because the party is over a credit limit. */
export function isOverLimit(error: unknown): boolean {
  const issues = (error as { envelope?: { issues?: { code: string }[] } } | null)?.envelope?.issues ?? [];
  return issues.some((i) => i.code === "party.credit_limit_exceeded" || i.code === "gold.party.over_weight_limit");
}

/** True when a posting was refused only because a table exchange rate is older than the company allows. */
export function isRateStale(error: unknown): boolean {
  const env = (error as { envelope?: { code?: string; issues?: { code: string }[] } } | null)?.envelope;
  const stale = (c: string | undefined) => c === "rate_stale" || c === "money.rate_stale";
  return stale(env?.code) || (env?.issues ?? []).some((i) => stale(i.code));
}

export interface StatementLine {
  date: IsoDate;
  doc_no: string;
  doc_type: DocType;
  doc_id: string;
  debit: Money;
  credit: Money;
  balance: Money;
}

/** Account review (TP-167): the state of one audit mark. */
export type ReviewState = "reviewed" | "flagged" | "cleared";

/** One audit mark on one movement; `scope` is `party:<id>` or `account:<id>`, `ref` names the movement. */
export interface ReviewMark {
  id: string;
  scope: string;
  ref: string;
  state: ReviewState;
  day: IsoDate;
  note: string;
}

export type PartyTab = "all" | "owes_us" | "we_owe" | "settled";

export interface PartyPageInput {
  q?: string;
  tab?: PartyTab;
  /** `debt` = largest balances first (ranked at book value). */
  sort?: "debt" | "name" | "code" | "newest";
  kind?: PartyKind | "all";
  staff?: boolean;
  group?: string;
  hidden?: boolean;
  limit?: number;
  offset?: number;
}

export interface PartyPage {
  rows: Party[];
  total: number;
  counts: Record<PartyTab, number>;
  /** What is owed to us and by us, per currency, never added together. */
  owes_us: Money[];
  we_owe: Money[];
  groups: string[];
}

export interface PartyCardInfo {
  invoices: { sale: number; purchase: number; sale_return: number; purchase_return: number };
  received: Money[];
  paid: Money[];
  last_visit: IsoDate | null;
  avg_pay_days: number | null;
  payments: number;
}

export type PartyDocumentType = "sale" | "purchase" | "sale_return" | "purchase_return" | "receipt" | "payment";

export interface PartyDocumentsInput {
  id: string;
  kind?: PartyDocumentType;
  /** A document state, or how far a sale or purchase is paid. */
  status?: "draft" | "posted" | "void" | "unpaid" | "partial" | "paid" | "overdue";
  from?: IsoDate;
  to?: IsoDate;
  limit?: number;
  offset?: number;
}

export interface PartyDocument {
  id: string;
  number: string;
  type: PartyDocumentType;
  date: IsoDate;
  amount: Money;
  status: "draft" | "pending" | "posted" | "void";
}

export interface DebtRow {
  party_id: string;
  code: string;
  name: string;
  phone: string;
  amount: Money;
}

export interface DebtUnit {
  unit: string;
  owes_us: DebtRow[];
  owes_us_total: Money;
  we_owe: DebtRow[];
  we_owe_total: Money;
}

export interface FollowUp {
  party_id: string;
  code: string;
  name: string;
  phone: string;
  balance: Money;
  overdue: Money;
  days_late: number | null;
  /** How long this person usually takes; null under three payments. */
  usual_days: number | null;
  later_than_usual: boolean;
  promised_on: IsoDate | null;
}

export interface FollowUps {
  as_of: IsoDate;
  rows: FollowUp[];
  total: number;
  promised_due: number;
  overdue: Money[];
}

export interface PartyStatement {
  party: Party;
  /** The unit this statement runs in (the base unit unless one was asked for). */
  unit?: string;
  /** The party's open balance in every unit it holds, base first. */
  balances?: Money[];
  /** Every unit that ever had a movement, base first; one statement tab each. */
  units?: string[];
  opening: Money;
  lines: StatementLine[];
  total_debit: Money;
  total_credit: Money;
}

export type ItemUnit = "piece" | "gram" | "box" | "kg" | "meter";

export interface Item {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: ItemUnit;
  price: Money;
  cost: Money;
  /** The buy price as typed, when it was in another currency than the books. */
  buy?: { price: Money; rate: DecStr } | null;
  on_hand: DecStr;
  reorder_level: DecStr;
  barcode: string;
  active: boolean;
  /** Its stock is counted (missing = yes). */
  tracked?: boolean;
  service?: boolean;
  description?: string;
  /** Percent; null = the company's rate. */
  tax_rate?: DecStr | null;
  /** A unit name of the shop's own ("roll"); empty = `unit`. */
  unit_label?: string;
  wholesale_price?: Money | null;
  colleague_price?: Money | null;
  /** It has a small picture (`core.item.picture`). */
  has_picture?: boolean;
  /** The bigger unit it is also sold in: a carton of 12. */
  pack?: { label: string; size: DecStr; price: Money | null; barcode: string } | null;
}

export interface ItemInput {
  name: string;
  code: string;
  category: string;
  unit: ItemUnit;
  price_minor: IntStr;
  cost_minor: IntStr;
  /** Currency of `price_minor` / `cost_minor`; missing = the base currency. */
  price_unit?: string;
  cost_unit?: string;
  /** Rate that turns a foreign `cost_minor` into base money; missing = the day's rate. */
  cost_rate?: DecStr;
  reorder_level: DecStr;
  barcode: string;
  /** The rest is for the shop edition; a missing key leaves the field as it is, null clears it. */
  service?: boolean;
  tracked?: boolean;
  description?: string | null;
  tax_rate?: DecStr | null;
  unit_label?: string | null;
  wholesale_price_minor?: IntStr | null;
  pack_label?: string | null;
  pack_size?: DecStr | null;
  pack_price_minor?: IntStr | null;
  pack_barcode?: string | null;
  colleague_price_minor?: IntStr | null;
  /** A small `data:image/` URL; empty or null takes the picture away. */
  picture?: string | null;
  /** New items only: what is already on the shelf, booked against the opening balance. */
  opening_qty?: DecStr | null;
  warehouse_id?: string | null;
}

/** A place that holds goods. `code` MAIN is the one every company starts with. */
export interface Warehouse {
  id: string;
  code: string;
  name: string;
  address: string;
  is_default: boolean;
  active: boolean;
  /** Items in stock there, and their value at cost. */
  items: number;
  value: Money;
}

export interface WarehouseInput {
  id?: string;
  name: string;
  address?: string | null;
  active?: boolean;
  is_default?: boolean;
}

export interface StockLevel {
  item_id: string;
  warehouse_id: string;
  on_hand: DecStr;
}

export interface StockTransfer {
  id: string;
  number: string;
  date: IsoDate;
  from_id: string;
  from_name: string;
  to_id: string;
  to_name: string;
  notes: string;
  voided: boolean;
  lines: { item_id: string; item_name: string; qty: DecStr }[];
}

export interface StockTransferInput {
  from_id: string;
  to_id: string;
  date?: IsoDate;
  notes?: string | null;
  lines: { item_id: string; qty: DecStr }[];
}

/** A posted count or one-off correction. */
export interface StockCountSummary {
  id: string;
  date: IsoDate;
  warehouse_id: string;
  warehouse_name: string;
  reason: string;
  items: number;
}

export interface StockMove {
  id: string;
  date: IsoDate;
  item_id: string;
  item_name: string;
  doc_no: string;
  /** `adjust` and `transfer` carry their sign in `qty`. */
  kind: "in" | "out" | "adjust" | "transfer";
  qty: DecStr;
  warehouse_id?: string;
  warehouse_name?: string;
  /** The invoice behind the move, when there is one. */
  invoice_id?: string;
  /** What was typed on a manual receipt or issue. */
  note?: string;
}

export interface StockMoveQuery {
  item_id?: string;
  warehouse_id?: string;
  from?: IsoDate;
  to?: IsoDate;
  limit?: number;
}

export interface InvoiceLine {
  /** Read back only: the item's own code and unit name, for the printed paper. */
  item_code?: string;
  unit_label?: string;
  item_id: string;
  item_name: string;
  unit: ItemUnit;
  qty: DecStr;
  unit_price: Money;
  discount: Money;
  total: Money;
  settle_date?: IsoDate | null;
  /** Position of the stored line, from 1. */
  seq?: number;
  /** On a line of a return: the `seq` of the invoice line it gives back. */
  return_seq?: number | null;
  /** On a line of a posted invoice that can be returned: what returns have not taken of it. */
  returnable_qty?: DecStr;
  seller_id?: string | null;
  seller_name?: string | null;
  has_photo?: boolean;
  /** What was typed for the line, else the item's name. */
  description?: string | null;
  warehouse_id?: string | null;
  warehouse_name?: string | null;
  tax?: Money;
  tax_rate?: DecStr | null;
  /** The line in the currency the invoice is owed in. */
  doc_total?: Money | null;
  doc_unit_price?: Money | null;
  doc_discount?: Money | null;
  /** The line as it was typed: what the edit form and a copy start from. */
  input?: InvoiceDraftLine;
}

export interface SettlementSplit {
  /** Due by the asked date. */
  due: Money;
  tomorrow: Money;
  later: Money;
}

/** Party balances split by settlement date; positive means the party owes us. */
export interface PartyValueDates extends SettlementSplit {
  as_of: IsoDate;
  rows: (SettlementSplit & { party_id: string; name: string; total: Money })[];
}

export type InvoiceKind = "sale" | "purchase" | "sale_return" | "purchase_return";

export interface InvoiceSummary {
  id: string;
  number: string;
  kind: InvoiceKind;
  date: IsoDate;
  due_date: IsoDate;
  party_id: string;
  party_name: string;
  /** The number in the party's own count, when the party starts one. */
  party_no?: string | null;
  total: Money;
  paid: Money;
  status: DocStatus;
  pay_status: PayStatus;
  /** Money agreed, goods not handed over (sale) or received (purchase) yet. */
  delivery_pending?: boolean;
  delivered_date?: string;
  /** Who took the goods (TP-311). */
  receiver_name?: string | null;
  /** How many times a posted invoice was edited. */
  edits?: number;
  /** Total and paid in the document currency, when the invoice is owed in it. */
  doc_total?: Money;
  paid_doc?: Money | null;
}

/** One page of invoices, found and summed by the server. */
export interface InvoicePageQuery {
  kind?: InvoiceKind;
  party_id?: string;
  status?: DocStatus;
  pay?: PayStatus | "open" | "overdue";
  search?: string;
  from?: IsoDate;
  to?: IsoDate;
  /** Sales and purchases only. */
  no_returns?: boolean;
  limit?: number;
  offset?: number;
}
export interface InvoicePage {
  rows: InvoiceSummary[];
  count: number;
  totals: { total: Money; paid: Money; open: Money };
}

export interface InvoicePayment {
  /** The cheque behind a payment by cheque. */
  cheque?: { id: string; status: ChequeStatus; direction: "received" | "issued" } | null;
  /** What money of another currency than the debt paid off. */
  settled?: Money | null;
  id: string;
  number: string;
  date: IsoDate;
  method: PayMethod;
  /** The box or bank it went through. */
  account_name?: string;
  amount: Money;
  reference?: string;
}

export interface Invoice extends InvoiceSummary {
  extra?: { base_minor: IntStr; doc_minor: IntStr | null; account_id: string | null } | null;
  /** The stock movements this invoice made. */
  moves?: {
    id: string;
    number: string;
    date: IsoDate;
    item_name: string;
    warehouse_name: string;
    direction: "in" | "out";
    qty: DecStr;
  }[];
  /** The buyer as the printed paper shows them; `previous` is what they owed before this invoice. */
  buyer?: { phone: string; address: string; city: string; previous: Money | null } | null;
  lines: InvoiceLine[];
  subtotal: Money;
  discount: Money;
  tax: Money;
  /**
   * Sales & Inventory: what a posted sale made, tax apart and its returns taken off, from the cost posted with it.
   * Only for those who may see cost, and only when the figure is not a guess.
   */
  profit?: Money;
  notes: string;
  payments: InvoicePayment[];
  /** Document currency code when the invoice is told in a foreign currency (the books stay in base). */
  doc_unit?: string;
  /** Frozen rate: base units per 1 unit of `doc_unit`. */
  rate?: string | null;
  rate_source?: string | null;
  rate_at?: string | null;
  /** The customer owes `doc_total` in this currency, whatever the rate does later. */
  owed_unit?: string | null;
  doc_subtotal?: Money;
  doc_discount?: Money;
  doc_tax?: Money;
  warehouse_id?: string | null;
  warehouse_name?: string | null;
  /** The whole-invoice discount as typed; it is already inside the lines' discounts. */
  spread_minor?: IntStr | null;
  /** The version this one replaced, and the one that replaced it. */
  replaces?: string | null;
  replaced_by?: string | null;
  /** The invoice this return takes back. */
  return_of?: { id: string; number: string } | null;
  /** The part of the discount bought with club points; an edit keeps it. */
  club_discount?: Money;
  /** Returns of this invoice that are not void. */
  returns?: InvoiceSummary[];
  /** What is left to give back of each item of a posted invoice. */
  returnable?: { item_id: string; qty: DecStr }[];
}

export interface InvoiceDraftLine {
  /** On a line of a return: the `seq` of the invoice line it gives back; else in item order. */
  return_seq?: number;
  /** Empty when the line is only words (`description`). */
  item_id: string;
  description?: string;
  warehouse_id?: string;
  tax_rate?: DecStr;
  /** true: `qty` and `unit_price_minor` are per pack. */
  pack?: boolean;
  pack_size?: DecStr;
  pack_label?: string;
  qty: DecStr;
  /** A line of a return may leave both out: it then takes its part of the line it gives back. */
  unit_price_minor?: IntStr;
  discount_minor?: IntStr;
  /** Settlement date of this line when it differs from the due date. */
  settle_date?: IsoDate;
  /** Who sold this line (sales only): an employee party. */
  seller_id?: string;
}

export interface InvoiceDraft {
  delivery_pending?: boolean;
  kind: InvoiceKind;
  /** The posted invoice a return takes back. */
  return_of?: string;
  party_id: string;
  date: IsoDate;
  due_date: IsoDate;
  lines: InvoiceDraftLine[];
  notes: string;
  /** A document number typed by the user (empty = the series gives it). */
  number?: string;
  post: boolean;
  /** The user confirmed posting past the party's credit limit. */
  over_limit_ok?: boolean;
  /** This invoice carries no VAT, whatever the company's rate. */
  tax_exempt?: boolean;
  /** Club points spent as a discount on this posted sale. */
  club_redeem_points?: string;
  /** Document currency code (empty or the base unit = base money). Amounts stay in the base unit. */
  doc_unit?: string;
  /** The typed rate (base units per 1 unit of `doc_unit`) and where it came from. */
  rate?: string;
  rate_source?: string;
  rate_at?: string;
  /** true: the server fetches the rate from `rate_source` now and freezes it on the invoice. */
  live_rate?: boolean;
  /** The user accepted a stale table rate. */
  accept_stale?: boolean;
  /** Nobody is named: the invoice must be paid in full. */
  walk_in?: boolean;
  warehouse_id?: string;
  /** One discount on the whole invoice, shared over the lines. */
  discount_minor?: IntStr;
  /** Prices are in `doc_unit` and the debt is kept in it. */
  owed_in_doc?: boolean;
  /** Edit: the posted or draft invoice this one takes the place of. */
  replaces?: string;
  /** A walk-in return: the account to pay it back from, when the sale's own money does not cover it. */
  refund_account_id?: string;
  /** What is paid at the counter, saved together with the invoice. */
  payments?: InvoiceTender[];
  /** Freight, duty and the like of a purchase, spread into the stock cost: in the lines' currency,
   * or in the base currency when `extra_account_id` paid it instead of the seller being owed. */
  extra_minor?: IntStr;
  extra_account_id?: string;
}

/** A payment told on the invoice itself. */
export type InvoiceTender = Omit<PaymentInput, "kind" | "party_id" | "invoice_id" | "date" | "reference"> & {
  reference?: string;
  date?: IsoDate;
};

export interface MoneyAccount {
  id: string;
  name: string;
  kind: "cash" | "bank";
  account_no: string;
  /** Bank branch name or code. */
  branch?: string;
  balance: Money;
  /** false once hidden; only listed with `{ all: true }`. */
  active?: boolean;
  /** Name of the bank of this account (a bank-list name; Tahesab "نام این حساب بانکی"). */
  bank?: string;
  /** Date the account was opened (YYYY-MM-DD); "" when unknown. */
  open_date?: string;
  /** true: the account is left out of the pickers of the voucher screens. */
  hide_in_vouchers?: boolean;
  description?: string;
  /** Number of the box or bank, given by the server on creation. */
  code: string;
  /** What the shop calls this account; a label only, the books keep every box and bank as an asset. */
  class: AccountType;
  category: string;
  /** Its account in the chart: what `core.ledger.*` asks for. */
  ledger_id: string | null;
  /** What names it: lines of the ledger, receipts and payments, expenses. */
  counts: { moves: number; payments: number; expenses: number };
}

/** A bank of the bank list (Tahesab TBANKHA). Hidden banks (`active: false`) are never deleted. */
export interface Bank {
  id: string;
  name: string;
  address: string;
  phone1: string;
  phone2: string;
  phone3: string;
  active: boolean;
}

export interface BankInput {
  id?: string;
  name: string;
  address?: string;
  phone1?: string;
  phone2?: string;
  phone3?: string;
  active?: boolean;
}

export interface TransferInput {
  from_id: string;
  to_id: string;
  amount_minor: string;
  /** What arrives, when the two accounts hold different currencies. */
  to_amount_minor?: string;
  /** Bank or wire fee in the base currency (same-currency transfers only). */
  fee_minor?: string;
  fee_account_id?: string;
  date: IsoDate;
  memo: string;
  /** The transfer this one corrects; it is reversed in the same step. */
  replaces?: string;
}

/** Foreign money held on cash and bank accounts, at average cost in the base currency. */
export interface ExchangePosition {
  positions: { unit: string; held: Money; cost: Money; rate: Money }[];
  realised: Money;
}

/** What a revaluation of one foreign currency changes at a chosen date and rate (D23). */
export interface RevalueInput {
  /** Currency code, e.g. "USD". */
  unit: string;
  /** Base units per one unit of the currency. */
  rate: string;
  date: IsoDate;
  note?: string;
}

export interface RevaluePreview {
  unit: string;
  date: IsoDate;
  rate: string;
  rows: {
    account_id: string;
    account: string;
    party_id: string | null;
    held: Money;
    old_value: Money;
    new_value: Money;
    difference: Money;
  }[];
  total: Money;
}

export interface CashAccountInput {
  id?: string;
  name: string;
  kind: "cash" | "bank";
  account_no: string;
  branch?: string;
  active: boolean;
  bank?: string;
  open_date?: string;
  hide_in_vouchers?: boolean;
  /** Currency of a new account; the base currency when left out. */
  unit_id?: string;
  description?: string;
  /** Left out: the next one on creation, unchanged on an edit. */
  code?: string;
  class?: AccountType;
  category?: string;
  /** What it holds, in its own currency: the difference to the books is posted against the opening balances. */
  balance?: IntStr;
  /** Base units per one of the account's currency, for `balance`; left out, the rate table's. */
  rate?: string;
}

export interface AccountInput {
  id?: string;
  code: string;
  name: string;
  type: AccountType;
  parent_id: string | null;
  is_group: boolean;
  active: boolean;
}

export interface Currency {
  id: string;
  code: string;
  name: string;
  scale: number;
  active: boolean;
  base: boolean;
}

export interface CurrencyInput {
  id?: string;
  code: string;
  name: string;
  scale: number;
  active: boolean;
}

export interface PaymentDoc {
  id: string;
  number: string;
  kind: "receipt" | "payment" | "transfer";
  date: IsoDate;
  party_id: string | null;
  party_name: string;
  account_id: string;
  account_name: string;
  amount: Money;
  destination_account?: string;
  destination_name?: string;
  /** The other side of a currency exchange. */
  received?: Money;
  method: PayMethod;
  reference: string;
  status: DocStatus;
  /** Foreign documents only: the base-currency equivalent frozen at posting and the rate it used. */
  base_minor?: IntStr | null;
  rate?: string | null;
  rate_source?: string | null;
  rate_at?: string | null;
  memo?: string;
  /** The invoice this receipt or payment settles. */
  invoice_id?: string | null;
  /** The receiving account of a transfer. */
  to_account_id?: string;
}

/** A row of the shop's money list: with the invoice it settles and the state of its cheque. */
export interface ShopPaymentDoc extends PaymentDoc {
  invoice_number?: string;
  invoice_kind?: InvoiceKind;
  cheque_status?: ChequeStatus;
  cheque_due?: IsoDate;
  cheque_bank?: string;
  cheque_written?: IsoDate | "";
  cheque_note?: string;
  /** Set when one amount was split over several invoices: the whole of it. */
  batch_amount?: Money;
  /** The invoices it settles, each with what is open on it once the document is taken back. */
  settles?: { id: string; number: string; date: IsoDate; open: Money }[];
  /** Base units per one unit of the invoices' currency, when the money was another one. */
  settle_rate?: string | null;
  /** A transfer's fee and the account it went to. */
  fee_minor?: string;
  fee_account_id?: string;
}

export interface ShopMoneyQuery {
  from?: IsoDate;
  to?: IsoDate;
  kind?: PaymentDoc["kind"];
  method?: PayMethod;
  account_id?: string;
  party_id?: string;
  search?: string;
  /** Leave out what was voided. */
  no_void?: boolean;
  /** Receipts and payments only. */
  no_transfers?: boolean;
  limit?: number;
  offset?: number;
}

export interface ShopMoneyPage {
  rows: ShopPaymentDoc[];
  count: number;
  totals: { received: Money; paid: Money };
}

export interface ShopPaymentInput extends PaymentInput {
  /** Invoices settled by this one amount, oldest first. */
  invoice_ids?: string[];
  /** The receipt or payment this one corrects; it is reversed in the same step. */
  replaces?: string;
}

export interface CashBoxDay {
  account_id: string;
  name: string;
  unit: string;
  opening: Money;
  received: Money;
  paid: Money;
  expected: Money;
  last: { date: IsoDate; counted: Money; difference: Money } | null;
  denominations: IntStr[];
}

export interface CashDay {
  date: IsoDate;
  boxes: CashBoxDay[];
}

/** Where a quoted rate came from. */
export type RateFrom = "base" | "table" | "live";

export interface RateQuote {
  unit: string;
  base: string;
  /** Base units per 1 unit of `unit`; null when no rate is known. */
  rate: string | null;
  source: string;
  at: string;
  from: RateFrom;
  /** The day the table rate is for; `stale` = older than the asked date (confirm before using). */
  rate_date?: string | null;
  stale?: boolean;
}

export interface PaymentInput {
  kind: "receipt" | "payment";
  /** Left out: taken from the invoice; with neither, the money is booked as other income or a general expense. */
  party_id?: string;
  account_id: string;
  date: IsoDate;
  amount_minor: IntStr;
  method: PayMethod;
  reference: string;
  memo?: string;
  /** F49: where a payment goes (the payee's account number and the holder's name); optional. */
  destination_account?: string;
  destination_name?: string;
  invoice_id: string | null;
  /** Cheque tenders only; the number defaults to the reference. */
  cheque_due_date?: IsoDate;
  /** The date written on the cheque (it can differ from the receive and due dates). */
  cheque_date?: IsoDate;
  cheque_note?: string;
  cheque_bank?: string;
  /** The day the party line counts for settlement (a cheque counts on its due date). */
  value_date?: IsoDate;
  /** A foreign-currency document: the typed rate (base units per 1 unit) and where it came from. */
  rate?: string;
  rate_source?: string;
  rate_at?: string;
  /** true: the server fetches the rate from `rate_source` now and freezes it on the document. */
  live_rate?: boolean;
  /** Money taken in one currency for a debt kept in another, and the rate between them. */
  settle_unit?: string;
  settle_rate?: string;
  /** Or how much of the debt this money settles, in the debt's own currency. */
  settle_minor?: IntStr;
}

/** One posted entry with its lines, as the document detail shows it. */
export interface JournalDetail {
  id: string;
  number: string;
  date: IsoDate;
  memo: string;
  state: string;
  lines: {
    account: string;
    party: string;
    debit: Money;
    credit: Money;
    memo: string;
    /** Base units per one of the line's currency; empty on a base-currency line. */
    rate?: string;
    /** A line the books added so that every currency balances by itself. */
    clearing?: boolean;
  }[];
}

export interface DocumentRow {
  id: string;
  number: string;
  type: DocType;
  date: IsoDate;
  party_name: string;
  amount: Money;
  /** Gold weight of the document (commodity lines), absent for money-only documents. */
  weight?: Money | null;
  status: DocStatus;
  created_by: string;
  /** The ledger entry an owner or admin still has to approve, while the document is held. */
  approval_entry_id?: string | null;
  /** A hand-made journal entry that can still be reversed. */
  reversible?: boolean;
  /** Number of the reversing document, once this one has been reversed or voided. */
  reversed_by?: string | null;
  /** The words of a journal entry, e.g. whose drawer an opening or owner amount went into. */
  memo?: string | null;
  /** Lines of its ledger entry; 0 when it has none. */
  lines: number;
}

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense";

export interface Account {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  parent_id: string | null;
  is_group: boolean;
  balance: Money;
  active?: boolean;
  /** Accounts the posting rules rely on: only code and name can change. */
  system?: boolean;
  /** System key of a posting account (`ar`, `gold_stock`...); the UI shows its translated name. */
  key?: string | null;
}

export interface LedgerLine {
  date: IsoDate;
  doc_no: string;
  doc_type: DocType;
  memo: string;
  debit: Money;
  credit: Money;
  balance: Money;
}

export interface JournalLineInput {
  account_id: string;
  party_id?: string;
  debit_minor: IntStr;
  credit_minor: IntStr;
  /** A foreign currency: the amounts are in it, with its rate and their value in the base unit. */
  unit?: string;
  rate?: string;
  base_minor?: IntStr;
  memo?: string;
}

export interface JournalInput {
  date: IsoDate;
  memo: string;
  lines: JournalLineInput[];
}

/** A saved, not yet posted journal entry: any line may still be incomplete. */
export interface JournalDraft {
  id: string;
  version: number;
  date: IsoDate;
  memo: string;
  lines: Partial<JournalLineInput>[];
  /** Who saved it. */
  by: string;
}

export interface LedgerPage {
  rows: (LedgerLine & {
    id: string;
    doc_id: string;
    party: string;
    /** The amount as it was entered, for a line in another currency. */
    own?: Money | null;
  })[];
  /** Rows of the period that match the search. */
  total: number;
  opening: Money;
  closing: Money;
  debit: Money;
  credit: Money;
  /** What the account holds in other currencies at the end of the period. */
  holdings: Money[];
}

/** One line of the opening document: a cash box or bank, or a party's balance. */
export type OpeningInput = {
  date: IsoDate;
  memo: string;
  /** Default `opening`; a withdrawal takes money lines only. */
  kind?: "opening" | "capital_in" | "capital_out";
  /** The document's own currency and its rate (base per unit): party lines without a unit are held in it. */
  currency?: string;
  rate?: string;
  lines: (
    | { account_id: string; amount_minor: IntStr; base_minor?: IntStr }
    | { party_id: string; side: "owes_us" | "we_owe"; amount_minor: IntStr; unit?: string; base_minor?: IntStr }
  )[];
};

export interface HomeDesk {
  user_name: string;
  business_date: IsoDate;
  open_documents: IntStr;
  sales_today: Money;
  sales_today_count: IntStr;
  cash_on_hand: Money;
  receivables_due: Money;
  recent: DocumentRow[];
  tasks: InboxItem[];
}

export interface Dashboard {
  revenue_month: Money;
  revenue_prev_month: Money;
  gross_profit: Money;
  gross_margin_pct: DecStr;
  cash_and_bank: Money;
  receivables: Money;
  payables: Money;
  sales_trend: { date: IsoDate; amount: Money }[];
  by_category: { label: string; amount: Money }[];
  top_customers: { name: string; amount: Money }[];
  cash_flow: { month: IsoDate; inflow: Money; outflow: Money }[];
}

export type InboxKind = "approval" | "exception" | "ai_draft";

export interface InboxItem {
  id: string;
  kind: InboxKind;
  /** Message suffix: the screen shows core.inbox.code.<code>. */
  code: string;
  params: Record<string, string>;
  created_at: string;
  doc_id: string | null;
  status: "open" | "done" | "rejected";
}

export interface AuditEvent {
  id: string;
  at: string;
  user: string;
  action: "create" | "post" | "void" | "update" | "login" | "settings" | "approve" | "close";
  entity: string;
  device: string;
  /** Id of the acting user, the value the user filter takes. */
  user_id?: string;
  /** Kind of the document the row is about (`ledger.journal_entry`, `trade.invoice`); empty when none. */
  kind?: string;
  /** Id of that document; empty when none. */
  doc_id?: string;
  /** Engine detail of the row; `data.changes` holds old and new values of an edit. */
  data?: unknown;
}

/** Filters of the audit view; every field narrows the list and none writes anything. */
export interface AuditQuery {
  /** Page size, 1..200 (default 50). */
  limit?: number;
  /** Cursor: only rows older than this id (the previous page's `next_before_id`). */
  before_id?: string;
  user_id?: string;
  /** First day (YYYY-MM-DD, UTC), inclusive. */
  from?: string;
  /** Last day (YYYY-MM-DD, UTC), inclusive. */
  to?: string;
  kind?: string;
  doc_id?: string;
}

export interface AuditPage {
  items: AuditEvent[];
  /** Pass it as `before_id` for the next page; null on the last page. */
  next_before_id: string | null;
}

export interface ReportColumn {
  key: string;
  /** Message key suffix: core.report.col.<label>. */
  label: string;
  kind: "text" | "money" | "qty" | "date" | "datetime" | "enum" | "pct";
}

export type ReportCell = string | Money;

export type ReportRow = Record<string, ReportCell>;

export interface ReportResult {
  id: string;
  from: IsoDate;
  to: IsoDate;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, ReportCell> | null;
  chart: { kind: "bar" | "line" | "donut"; label_key: string; value_key: string } | null;
  /** Profit and loss of the shop: the period the "previous" column covers. */
  compared?: { from: IsoDate; to: IsoDate };
  /** A list of debts: everything up to `to`, however old; `from` does not limit it. */
  as_of?: boolean;
  /** Sale lines of goods with no known cost: the profit shown is too high. */
  cost_missing?: number;
  /** Some amounts had no exchange rate and are left out of the second currency. */
  rate_missing?: boolean;
}

export interface Company {
  name: string;
  legal_name: string;
  tax_id: string;
  phone: string;
  address: string;
  city: string;
  /** Every sale line must name its seller. */
  seller_required?: boolean;
  /** Entries posted by members (not owners/admins) wait as drafts until an admin approves them. */
  approval_required?: boolean;
  /** How many days back a member may date a document; null means no limit. */
  backdate_days?: number | null;
  /** The company is hidden from the switcher (kept on the server, same on every device). */
  archived?: boolean;
  allow_negative_stock?: boolean;
  /** First day of the fiscal year as MM-DD; left out or empty = 01-01. */
  fiscal_year_start?: string;
  /** Cash box the vouchers start on (free text until the cash boxes are a list). */
  default_cash_box?: string;
  /** Currency code a new document starts in; empty = the base currency. */
  default_doc_currency?: string;
  /** The company's live-rate list as the JSON text the Home strip reads; empty = use the device list. */
  live_rates?: string;
  registration_number?: string;
  email?: string;
  website?: string;
  /** `#rrggbb` accent of printed papers and the customer's page; empty = none. */
  brand_color?: string;
}

/** The company's pictures as data URLs; "" = not set. */
export interface CompanyArt {
  logo: string;
  signature: string;
  stamp: string;
}

export interface CountryProfile {
  preset: "krg" | "iran" | "custom";
  currency: string;
  second_currency: string;
  calendar: "gregorian" | "jalali";
  weight_unit: "gram" | "mithqal";
  mithqal_grams: DecStr;
  rounding_minor: IntStr;
  tax_rate_pct: DecStr;
  /** IANA name; decides which calendar day it is in the shop. Older profiles have none: the preset's zone applies. */
  time_zone?: string;
  /** A shop's base currency is fixed by its first journal entry (read only). */
  currency_locked?: boolean;
}

export interface NumberingRule {
  doc_type: DocType;
  prefix: string;
  next: IntStr;
  padding: number;
}

export interface Role {
  id: string;
  name: string;
  permissions: string[];
}

export interface User {
  id: string;
  name: string;
  username: string;
  role_id: string;
  /** Every role held; `role_id` is the main one shown in lists. */
  roles: string[];
  active: boolean;
  last_login: string;
  /** Per-user limits: a cap on one document (smallest money unit, empty = none) and a void ban. */
  limits?: {
    max_invoice_minor: string;
    max_discount_pct?: string;
    max_line_discount_pct?: string;
    max_lines?: string;
    no_void: boolean;
    scale_only?: boolean;
    enter_doc_number?: boolean;
  };
}

export interface Device {
  id: string;
  name: string;
  platform: "web" | "desktop" | "android";
  last_seen: string;
  current: boolean;
}

/** One downloadable copy of every record of the workspace. */
export interface ExcelExport {
  export_id: string;
  folder: string;
  files: { path: string; model: string; mode: string; rows: number; bytes: number; sha256: string }[];
  rows: number;
  file_count: number;
  zip_name?: string;
  zip_b64?: string;
}

/** One changeset of an Excel import: what the file says against the app (X3). */
export type ExcelChangeKind = "update" | "conflict" | "insert" | "remove" | "restore" | "invalid";
export type ExcelFieldClass = "unchanged" | "excel_only" | "app_only" | "both_same" | "conflict" | "invalid";
export type ExcelChangesetState = "staged" | "applied" | "undone" | "discarded" | "superseded";
/** Which side wins for one conflicting field. */
export type ExcelSide = "excel" | "app";
export interface ExcelChangesetCounts {
  rows_in_file: number;
  baseline_rows: number;
  update: number;
  conflict: number;
  insert: number;
  remove: number;
  restore: number;
  invalid: number;
  fields_unchanged: number;
  fields_app_only: number;
  fields_both_same: number;
}
export interface ExcelChangeset {
  id: string;
  workbook_id: string;
  generation: number;
  model: string;
  rel_path: string;
  file_name: string;
  ingested_at: string;
  counts: ExcelChangesetCounts;
  /** "mass_removal:<n>" or "already_applied_file". */
  warnings: string[];
  mass_removal: boolean;
  source: string;
  state: ExcelChangesetState;
}
export interface ExcelFieldChange {
  key: string;
  label: string;
  class: ExcelFieldClass;
  base: string;
  app: string;
  excel: string;
  excel_raw?: unknown;
  app_raw?: unknown;
  base_raw?: unknown;
}
export interface ExcelChange {
  id: string;
  kind: ExcelChangeKind;
  row_no: number;
  record_id: string | null;
  label: string;
  base_ver: number;
  app_ver: number;
  selected: boolean;
  /** "<code>:<field>" or "rejected:<message>". */
  messages: string[];
  fields: ExcelFieldChange[];
}
export interface ExcelRun {
  kind: string;
  at: string;
  counts: Record<string, number>;
}
export interface ExcelChangesetDetail {
  changeset: ExcelChangeset;
  changes: ExcelChange[];
  last_run: ExcelRun | null;
}
export interface ExcelApplyRow {
  change_id: string;
  fields?: Record<string, ExcelSide>;
}
export interface ExcelApplySkip {
  change_id: string;
  reason: string;
  messages?: string[];
}
export interface ExcelApplyResult {
  run_id: string;
  applied: number;
  skipped: ExcelApplySkip[];
  changeset_id: string;
}
export interface ExcelUndoResult {
  run_id: string;
  undone: number;
  skipped: { record_id: string; reason: string }[];
  changeset_id: string;
}
export interface BackupFile {
  file_name: string;
  content: string;
  tables: number;
  rows: number;
  last_backup: string;
  /** True when the file is protected with the password given. */
  sealed: boolean;
}

/** One line of who did what with backups. */
export interface BackupEvent {
  at: string;
  action: "made" | "downloaded" | "restored" | "automatic";
  file: string;
  /** Empty for the automatic job. */
  who: string;
}

/** What a restore wrote, with the records it replaced. */
export interface RestoreResult {
  tables: number;
  rows: number;
  previous_name: string;
  previous: string;
  previous_sealed: boolean;
  /** Trial balance of the restored books; `unbalanced` is 0 when they are consistent. */
  ledger?: { entries: number; lines: number; unbalanced: number; ok: boolean };
}

/** The dry run of a restore: what is in the file and what the target holds. Nothing is written. */
/** One shop found in the file of another program. Amounts are whole units, as that program shows them. */
export interface ImportShop {
  id: string;
  name: string;
  from: IsoDate | null;
  to: IsoDate | null;
  counts: Record<string, number>;
  sums: Record<string, string>;
  /** The books hold dollars; `rate` is the shop's own rate, or null when it never set one. */
  dollars: boolean;
  rate: string | null;
  notes: Record<string, number>;
  /** The day this same shop was taken over before. */
  already?: IsoDate;
}
export interface ImportCompare {
  same: number;
  rounded: number;
  different: number;
  rows: {
    name: string;
    unit: string;
    state: "same" | "rounded" | "different";
    zhmeryar_minor: string;
    purchases_minor: string;
    sarbast_minor: string;
  }[];
}
export interface ImportReport {
  shop: { name: string };
  unit: string;
  differences: number;
  customers: ImportCompare;
  /** Quantities in thousandths. */
  stock: ImportCompare;
  accounts: ImportCompare;
  trial: { debit_minor: string; credit_minor: string; balanced: boolean };
  notes: Record<string, { count: number; samples: string[] }>;
}
export interface ImportStatus {
  /** `differences`: nothing was written, the owner decides. */
  state: "ready" | "running" | "done" | "differences" | "failed";
  done: number;
  total: number;
  report: ImportReport | null;
  error: { code: string; detail?: string | null } | null;
}
export interface BackupCheck {
  sealed: boolean;
  /** `ok` when the file carries a checksum and it matches; `none` for a copy made before checksums. */
  checksum: "ok" | "none";
  app_version: string;
  schema_version: number;
  created_at: string;
  company: string;
  tables: string[];
  rows: number;
  /** Journal entries already in the target workspace; a restore only goes into an empty one. */
  target_entries: number;
  target_empty: boolean;
  confirm_word: string;
}

/** Layout of printed invoices and receipts; `80mm` is a thermal roll. */
export interface PrintSettings {
  paper: "A4" | "A5" | "80mm";
  copies: number;
  /** Open the print preview right after an invoice is posted. */
  auto_print: boolean;
  /** Print manager: auto-print applies to invoices (needs `auto_print`). */
  auto_print_invoices: boolean;
  /** Print manager: auto-print applies to receive/pay vouchers (needs `auto_print`). */
  auto_print_receipts: boolean;
  show_balance: boolean;
  show_notes: boolean;
  /** Reference / transfer text on receipts. */
  show_reference: boolean;
  show_signatures: boolean;
  show_tax_id: boolean;
  // parts of the Sales & Inventory papers; left out = shown
  show_logo?: boolean;
  show_stamp?: boolean;
  show_phone?: boolean;
  show_address?: boolean;
  show_buyer_contact?: boolean;
  show_item_code?: boolean;
  show_unit?: boolean;
  show_discount?: boolean;
  show_tax?: boolean;
  show_words?: boolean;
  show_payments?: boolean;
  show_page_numbers?: boolean;
  header_note: string;
  footer_note: string;
  /** SHA-256 hex of the print password; empty = printing is not locked. */
  lock: string;
}

/** One exchange rate: a unit of `code` is worth `rate` units of the base currency. */
export interface CurrencyRate {
  code: string;
  rate: string;
  /** Optional own buy and sell rates (exam row 11): receipts use buy, payments sell; empty = the plain rate. */
  buy_rate?: string;
  sell_rate?: string;
  /** In force from this day (`YYYY-MM-DD`) until the next dated row of the same code; none = any day. */
  date?: string;
  /** When the rate was last changed (ISO timestamp); set by the server. */
  at?: string;
}

/** One company (workspace) of this login. */
export interface CompanyEntry {
  slug: string;
  name: string;
  current: boolean;
  /** Archived companies are hidden from the switcher; their data is kept (FLOW-6.4). */
  archived?: boolean;
  email: string;
  phone: string;
  status: "active" | "archived";
}

/** Everything but the name is saved on the company's profile once it is made. */
export interface CompanyCreateInput {
  name: string;
  registration_no?: string;
  tax_id?: string;
  /** Code of the base currency; fixed by the first journal entry. */
  currency?: string;
  email?: string;
  phone?: string;
  address?: string;
  website?: string;
  /** First day of the fiscal year, MM-DD. */
  fiscal_start?: string;
}

/** One edition profile per company (SB-54); more ids can be added by new modules. */
/** System accounts whose names the setup wizard sends in the setup language. */
export type SystemNameKey =
  | "cash"
  | "bank"
  | "ar"
  | "ap"
  | "sales"
  | "sales_returns"
  | "purchases"
  | "cogs"
  | "inventory"
  | "tax_payable"
  | "tax_receivable"
  | "rounding"
  | "retained_earnings"
  | "opening_balance"
  | "stock_adjustment"
  | "cash_over_short"
  | "fx_clearing"
  | "cheques_on_hand"
  | "cheques_payable"
  | "general_expense"
  | "other_income"
  | "fx_gain_loss"
  | "walk_in_customer"
  | "gold_profit"
  | "gold_sales_discount"
  | "gold_stock"
  | "gold_party"
  | "gold_cost_of_sales"
  | "gold_opening"
  | "gold_weight_diff"
  | "gold_sales"
  | "gold_wage"
  | "gold_purchases"
  | "gold_making_cost"
  | "coin_stock"
  | "coin_party"
  | "stone_stock"
  | "stone_cost"
  | "plating_income"
  | "plating_cost"
  | "gold_workshop"
  | "gold_workshop_loss"
  | "gold_conversion"
  | "coin_cost";

export type EditionProfileId = "general" | "inventory" | "gold";

export interface Settings {
  /** The company's edition profile; absent on a backend that predates profiles. */
  edition?: { profile: EditionProfileId };
  print: PrintSettings;
  /** How tax is typed on invoices; absent = per line. */
  sales?: { tax_mode: "line" | "invoice" };
  /** Hidden columns the company chose per list, by list name. */
  columns?: Record<string, string[]>;
  rates: CurrencyRate[];
  company: Company;
  profile: CountryProfile;
  numbering: NumberingRule[];
  users: User[];
  roles: Role[];
  devices: Device[];
  backup: {
    last_backup: string;
    auto: boolean;
    keep_days: number;
    /** Newest copies kept by the automatic backup. */
    keep_count: number;
    /** Hours between automatic copies (24 = daily). */
    interval_hours: number;
    last_auto?: string;
    last_error?: string;
    folder?: string;
    /** Automatic backups kept on the server, newest first. */
    files?: { name: string; bytes: number; at: string }[];
  };
  /** Attachment limits the server enforces (1..25 MB, 1..50 files per record). */
  attachments: { max_mb: number; max_files: number };
}

export type SettingsPatch =
  | { section: "company"; value: Company }
  | { section: "sales"; value: NonNullable<Settings["sales"]> }
  | { section: "profile"; value: CountryProfile }
  | { section: "numbering"; value: NumberingRule[] }
  | { section: "backup"; value: Settings["backup"] }
  | { section: "attachments"; value: Settings["attachments"] }
  | { section: "print"; value: PrintSettings }
  | { section: "columns"; value: Record<string, string[]> }
  | { section: "rates"; value: CurrencyRate[] }
  | { section: "user"; value: User }
  | { section: "edition"; value: { profile: EditionProfileId } }
  /** Legacy shortcut for the gold edition (kept for old callers): true = gold, false = general. */
  | { section: "modules"; value: { gold: boolean } };

export type ChequeStatus =
  | "on_hand"
  | "deposited"
  | "cleared"
  | "bounced"
  | "issued"
  | "paid"
  | "endorsed"
  | "returned";

export interface Cheque {
  id: string;
  number: string;
  bank: string;
  party_name: string;
  amount: Money;
  due_date: IsoDate;
  /** The day the cheque came in or went out (the document date). */
  received_date?: IsoDate;
  /** The date written on the cheque, when it was noted. */
  written_date?: IsoDate;
  note?: string;
  direction: "received" | "issued";
  status: ChequeStatus;
  /** Who the cheque was spent to; empty unless endorsed. */
  endorsed_to: string;
  /** The receipt or payment that made it; null when it came in another way. */
  payment_id?: string | null;
}

export interface InstalmentLine {
  id: string;
  seq: IntStr;
  due_date: IsoDate;
  /** Principal plus interest. */
  amount: Money;
  /** What settles it today (or on the asked date): late fee added, early bonus taken off. */
  payable: Money;
  overdue_days: number;
  status: "open" | "paid" | "void";
  paid_date: IsoDate | null;
  /** The down payment, due on the plan date. */
  is_down: boolean;
  cheque_number: string;
  /** Principal already received in partial receipts. */
  received_part: Money;
}

/** The instalment due-reminder rule (off by default); `days` is a whole number as text. */
export interface InstalmentReminderRule {
  enabled: boolean;
  days: IntStr;
}
/** What one "send reminders now" did. */
export interface InstalmentReminderRun {
  enabled: boolean;
  sent: number;
  already: number;
  no_phone: number;
}
/** One open instalment in the overdue / upcoming lists. */
export interface InstalmentDue {
  id: string;
  plan_id: string;
  invoice_number: string;
  party_id: string | null;
  party_name: string;
  seq: IntStr;
  due_date: IsoDate;
  payable: Money;
  overdue_days: number;
  cheque_number: string;
}

export type InstalmentPeriod = "days" | "weekly" | "monthly" | "jalali_monthly";

export interface InstalmentPlan {
  id: string;
  invoice_id: string;
  invoice_number: string;
  party_id: string;
  party_name: string;
  date: IsoDate;
  status: "active" | "closed";
  lines: InstalmentLine[];
}

/** Rates are basis points (1 % = 100); late and early rates are per day. */
export interface InstalmentDraft {
  invoice_id: string;
  count: number;
  first_due?: IsoDate;
  every_days: number;
  interest_bp: number;
  late_bp: number;
  early_bp: number;
  grace_days: number;
  /** Paid on the plan date; the rest is split into `count` parts. */
  down_payment_minor?: IntStr;
  period?: InstalmentPeriod;
  /** One cheque number per line (the down payment first when there is one); "" skips a line. */
  cheques?: string[];
}

/** What one debtor took of a request and has not deposited yet. */
export interface TransferShare {
  party_id: string;
  party_name: string;
  assigned: Money;
  announced: Money;
  pending: Money;
}

export interface TransferDeposit {
  id: string;
  party_name: string;
  amount: Money;
  date: IsoDate;
  tracking_code: string;
  status: "posted" | "void";
}

/** A creditor's account that our debtors are asked to pay (transfer reading). */
export interface TransferRequest {
  id: string;
  party_id: string;
  party_name: string;
  account_ref: string;
  bank: string;
  payee_name: string;
  date: IsoDate;
  status: "open" | "closed" | "void";
  amount: Money;
  announced: Money;
  unassigned: Money;
  payers: TransferShare[];
  deposits: TransferDeposit[];
}

export interface TransferRequestDraft {
  party_id: string;
  account_ref: string;
  bank: string;
  payee_name: string;
  amount_minor: IntStr;
  date: IsoDate;
  /** Currency code of the request; absent = the base currency. */
  unit?: string;
}

export interface BankLine {
  id: string;
  date: IsoDate;
  memo: string;
  amount: Money;
  match_id: string | null;
}

export interface BankRec {
  account_id: string;
  statement_balance: Money;
  book_balance: Money;
  statement: BankLine[];
  book: BankLine[];
}

export interface CashCountSetup {
  account_id: string;
  expected: Money;
  denominations: IntStr[];
}

export interface StockCountLine {
  item_id: string;
  code: string;
  name: string;
  unit: ItemUnit;
  expected: DecStr;
  counted: DecStr | null;
}

export interface StockCount {
  id: string;
  date: IsoDate;
  status: "open" | "posted";
  warehouse_id?: string;
  lines: StockCountLine[];
}

/** One fiscal year, from the company's year start. A closed year takes no more bookings. */
export interface FiscalYear {
  from: IsoDate;
  to: IsoDate;
  /** Read-only: the day lock or closed months cover it. */
  closed: boolean;
  /** Ended, and its profit has not been moved by a year close yet. */
  closing_due: boolean;
  /** Drafts that closing it would lock: dated up to its end and not locked yet. */
  drafts: number;
}
/** Newest first; never empty. */
export interface FiscalYears {
  today: IsoDate;
  years: FiscalYear[];
}

export interface CloseState {
  business_date: IsoDate;
  /** The last closed day: nothing may be posted on or before it (null = no lock). */
  lock_date?: IsoDate | null;
  /** Date of the latest posted document (null for an empty book): the report default period reaches it (D21). */
  latest_posted_date?: IsoDate | null;
  checks: { code: string; ok: boolean; count: number }[];
  periods: { month: IsoDate; status: "open" | "closed" | "locked" }[];
}

export interface UpdateInfo {
  available: boolean;
  version: string;
  current: string;
  /** Message suffixes: core.update.note.<code>. */
  notes: string[];
}

/** A photo or file attached to a record (FM-07). The bytes live once per content hash; this is the link. */
export interface AttachmentLink {
  id: string;
  owner_kind: string;
  owner_id: string;
  sha256: string;
  role: "slip" | "receipt" | "id" | "other";
  name: string;
  caption: string | null;
  mime: string;
  size: number;
  hidden: boolean;
  hidden_reason: string | null;
  hidden_at: string | null;
  superseded_by: string | null;
  closed_period: boolean;
  created_at?: string | null;
  /** An identity document the caller may not open: no thumb, no bytes. */
  locked: boolean;
  /** A small data URL, or null. */
  thumb: string | null;
}

export interface AttachmentAddInput {
  owner_kind: string;
  owner_id: string;
  role?: AttachmentLink["role"];
  name: string;
  content_type: string;
  data_base64: string;
  thumb_base64?: string;
  width?: number;
  height?: number;
  caption?: string;
  /** The record sits in a closed period: allowed, but logged. */
  closed_period?: boolean;
}

export interface AttachmentAddResult {
  link: AttachmentLink;
  /** The same file was already on this record. */
  duplicate: boolean;
  /** Other records that already hold the same file (a hint, not an error). */
  also_on: { owner_kind: string; owner_id: string }[];
}

export type AiDraftKind = "receipt" | "payment" | "expense" | "invoice" | "gold_voucher";
export type AiProvider = "none" | "fake" | "ollama" | "openai_compat" | "router";
/** One AI draft as the list shows it; the posting happens only when a person confirms. */
export interface AiDraftRow {
  draft_id: string;
  kind: AiDraftKind;
  state: "open" | "confirmed" | "discarded";
  summary: string;
  source: string;
  created_at: string;
  version: number;
}
export interface AiDraftPreview {
  draft_id: string;
  version: number;
  journal: { side: "debit" | "credit"; ref: string; amount_minor: IntStr }[];
  blocking: string[];
}
export interface AiChatTurn {
  role: "user" | "assistant";
  text: string;
}
export interface AiChatReply {
  reply: string;
  provider: string;
  steps: number;
  stop: string;
  flagged: boolean;
  confirms_blocked: number;
  tokens: number;
  tool_trace: { tool: string; ok: boolean; code: string | null; blocked: boolean }[];
}
/** `sb_assist.text.parse`: what the sentence looks like, with party candidates when it is ambiguous. */
export interface AiParse {
  ok: boolean;
  data?: {
    kind: string;
    confidence: number;
    fields: {
      party?: {
        query: string;
        party_id: string | null;
        name?: string;
        candidates: { party_id: string; name: string }[];
      };
    } & Record<string, unknown>;
    missing: string[];
    warnings: string[];
  };
}
/** What the tenant chose for one hosted provider; keys never live here. */
export interface AiHostedSlot {
  enabled: boolean;
  egress_ack: boolean;
  model: string;
}
/** The `ai.hosted` setting: failover order, per-provider consent, and the name-redaction switch. */
export interface AiHosted {
  chain: string[];
  providers: Record<string, AiHostedSlot>;
  redact_names: boolean;
}
/** One provider in the chain as Settings shows it. `has_key` is all the UI ever learns about a key. */
export interface AiProviderRow {
  id: string;
  label: string;
  local: boolean;
  free: boolean;
  wire: string;
  default_model: string;
  models: string[];
  models_verified: boolean;
  docs_url: string;
  key_url: string;
  env: string | null;
  enabled: boolean;
  egress_ack: boolean;
  model: string;
  has_key: boolean;
  key_source: "keychain" | "env" | null;
  cooldown_secs: number;
}
export interface AiProvidersView {
  provider: AiProvider;
  redact_names: boolean;
  providers: AiProviderRow[];
}
export interface AiProviderTest {
  ok: boolean;
  provider: string;
  model: string;
  ms: number;
  error?: string;
}
export interface AiSettings {
  "ai.provider": AiProvider;
  "ai.model": string;
  "ai.base_url": string;
  "ai.egress_ack": boolean;
  "ai.daily_token_cap": string;
  "ai.retention_days": number;
  "ai.allow_confirm": boolean;
  "ai.max_confirm_minor": string;
  "ai.allowed_kinds": string[];
  "ai.hosted": AiHosted;
  "ai.egress_warning"?: string | null;
}
export interface AssistantAnswer {
  /** Message suffix: core.assistant.answer.<key>. */
  key: string;
  params: Record<string, string>;
  /** Optional deep link the answer refers to. */
  link: string | null;
  /** The records behind the answer, when it is about several. */
  rows?: {
    label: string;
    amount?: string | null;
    qty?: string | null;
    date?: string | null;
    link?: string | null;
  }[];
}

export interface ImportPreview {
  target: "parties" | "items";
  columns: string[];
  rows: string[][];
  issues: { row: number; column: string; code: string }[];
}

export interface SystemHello {
  company_name: string;
  business_date: IsoDate;
  open_documents: IntStr;
  sample_amount: Money;
  server_version: string;
  /** The workspace's gold module switch; absent when the backend does not say. */
  gold_enabled?: boolean;
  /** The company's edition profile (general | inventory | gold); absent when the backend does not say. */
  edition_profile?: EditionProfileId;
  /** May the signed-in person be told buy prices in warnings; absent = yes. */
  sees_cost?: boolean;
  /** First setup is finished. Absent when the backend does not say. */
  setup_done?: boolean;
}

/** The signed-in person, and what the backend can do for their account. */
export interface SessionMe {
  display_name: string;
  email: string;
  roles: string[];
  /** What opens the lock screen: the account's password, or a PIN set on this device's backend. */
  lock: "password" | "pin";
  can_edit_profile: boolean;
  can_read_only_key: boolean;
}

/** A key another program uses to reach this company over `/api/v1`; the secret is shown once. */
export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  read_only: boolean;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
}

type Empty = Record<string, never>;
type Done = { id: string; number: string };

/** Core capabilities of the v0.1 web UI (mock backend implements all of them). */
export interface CoreCapabilityTable extends ShopStockTable, ShopBooksTable, PortalCapabilities {
  "core.system.hello": CapabilitySpec<Empty, SystemHello>;
  "core.system.update": CapabilitySpec<Empty, UpdateInfo>;
  "core.session.unlock": CapabilitySpec<{ secret: string }, { ok: boolean }>;
  "core.session.me": CapabilitySpec<Empty, SessionMe>;
  /** End this session on the server. */
  "core.session.logout": CapabilitySpec<Empty, { ok: boolean }>;
  "core.account.profile": CapabilitySpec<
    { display_name: string; email: string; current_password: string },
    { ok: boolean }
  >;
  "core.member.remove": CapabilitySpec<{ user_id: string }, { ok: boolean }>;
  "core.token.list": CapabilitySpec<Empty, ApiKey[]>;
  "core.token.create": CapabilitySpec<
    { name: string; expires_in_days: number; read_only: boolean },
    { id: string; token: string }
  >;
  "core.token.revoke": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.setup.complete": CapabilitySpec<
    {
      company: Company;
      profile: CountryProfile;
      gold: boolean;
      edition_profile?: EditionProfileId;
      /** Name of the one default cash box seeded in the base currency (D8). */
      cash_box_name?: string;
      /** Names of the system accounts made on first use (cheques, exchange, general expense), in the setup language. */
      system_names?: Partial<Record<SystemNameKey, string>>;
      /** Starter chart of accounts, already named in the setup language (parents first). */
      coa?: {
        code: string;
        name: string;
        type: AccountType;
        parent_code?: string;
        is_group: boolean;
      }[];
    },
    { ok: boolean }
  >;
  "core.home.desk": CapabilitySpec<Empty, HomeDesk>;
  "core.dashboard.get": CapabilitySpec<Empty, Dashboard>;
  "core.dashboard.shop": CapabilitySpec<ShopDashboardInput, ShopDashboard>;
  /** `all` also returns hidden parties. */
  /** `all` adds hidden parties; `staff` adds employees to `kind: "all"`. */
  "core.party.list": CapabilitySpec<
    { kind?: PartyKind | "all"; all?: boolean; staff?: boolean; role?: string; born?: boolean; sort?: "newest" },
    Party[]
  >;
  /** Server-side person search, most recently used first. */
  "core.party.search": CapabilitySpec<PartySearchInput, { items: PartySearchHit[]; total_matches: number }>;
  /** How many people the search covers (decides how many letters to wait for). */
  "core.party.count": CapabilitySpec<
    { kind?: PartyKind | "all"; staff?: boolean; role?: string; all?: boolean },
    { total: number }
  >;
  "core.invoice.line_photo": CapabilitySpec<{ id: string; seq: number }, { data_url: string | null }>;
  "core.invoice.set_line_photo": CapabilitySpec<
    { id: string; seq: number; photo: { name: string; content_type: string; data_base64: string } | null },
    { ok: boolean; has_photo: boolean }
  >;
  "core.attachment.check": CapabilitySpec<{ sha256s: string[] }, { existing: string[] }>;
  "core.attachment.add": CapabilitySpec<AttachmentAddInput, AttachmentAddResult>;
  "core.attachment.list": CapabilitySpec<
    { owner_kind: string; owner_id: string; include_hidden?: boolean },
    {
      links: AttachmentLink[];
      max_per_owner: number;
      max_mb: number;
      /** The owner record sits in a closed period (computed on the server). */
      closed_period?: boolean;
      /** False for clerks: only a manager may hide or replace files of a closed period. */
      can_hide_closed?: boolean;
    }
  >;
  "core.attachment.get": CapabilitySpec<
    { link_id: string },
    { data_url: string; name: string; mime: string; size: number; sha256: string }
  >;
  "core.attachment.hide": CapabilitySpec<{ link_id: string; reason: string }, { link: AttachmentLink }>;
  "core.attachment.supersede": CapabilitySpec<
    {
      link_id: string;
      name: string;
      content_type: string;
      data_base64: string;
      thumb_base64?: string;
      reason?: string;
    },
    AttachmentAddResult
  >;
  "core.attachment.counts": CapabilitySpec<
    { owner_kind: string; owner_ids: string[] },
    { counts: Record<string, number> }
  >;
  /** Costs and other income recorded by reason. */
  "core.expense.list": CapabilitySpec<{ from?: IsoDate; to?: IsoDate }, ExpenseRow[]>;
  "core.expense.save": CapabilitySpec<ExpenseInput, { id: string; number: string }>;
  /** One contact pays another through us (hawale between contacts), in the base unit. */
  "core.party.transfer": CapabilitySpec<
    { from_party_id: string; to_party_id: string; amount_minor: IntStr; date: IsoDate; reason?: string; note?: string },
    { id: string; number: string }
  >;
  /** Master lists of names the forms pick from. */
  "core.list.list": CapabilitySpec<Record<string, never>, ListItem[]>;
  "core.list.save": CapabilitySpec<{ id?: string; kind: MasterKind; name: string; note?: string }, ListItem>;
  "core.list.delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.review.list": CapabilitySpec<{ scope: string }, ReviewMark[]>;
  "core.review.mark": CapabilitySpec<{ scope: string; ref: string; state: ReviewState; note?: string }, ReviewMark>;
  "core.notebook.list": CapabilitySpec<Empty, NotebookEntry[]>;
  "core.notebook.save": CapabilitySpec<
    { id?: string; day: IsoDate; text: string; sms_number?: string; sms_text?: string },
    NotebookEntry
  >;
  "core.notebook.delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.occasion.list": CapabilitySpec<Empty, Occasion[]>;
  "core.occasion.save": CapabilitySpec<{ id?: string; name: string; day: IsoDate; yearly: boolean }, Occasion>;
  "core.occasion.delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.party.statement": CapabilitySpec<{ id: string; unit?: string }, PartyStatement>;
  "core.party.page": CapabilitySpec<PartyPageInput, PartyPage>;
  "core.party.next_code": CapabilitySpec<{ kind?: PartyKind }, { code: string }>;
  "core.party.card": CapabilitySpec<{ id: string }, PartyCardInfo>;
  "core.party.documents": CapabilitySpec<PartyDocumentsInput, { total: number; rows: PartyDocument[] }>;
  "core.party.debts": CapabilitySpec<{ as_of?: IsoDate }, { as_of: IsoDate; units: DebtUnit[] }>;
  "core.party.followups": CapabilitySpec<
    { as_of?: IsoDate; sort?: "amount" | "days"; limit?: number; offset?: number; promised_only?: boolean },
    FollowUps
  >;
  /** Balances in currencies other than the base unit, one row per party that has any. */
  "core.party.foreign_balances": CapabilitySpec<Record<string, never>, { party_id: string; balance: Money[] }[]>;
  "core.party.value_dates": CapabilitySpec<{ as_of: IsoDate; id?: string }, PartyValueDates>;
  "core.party.create": CapabilitySpec<PartyInput, Party>;
  "core.party.update": CapabilitySpec<PartyInput & { id: string; active?: boolean }, Party>;
  "core.party.delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  /** Renames a group on all its contacts; an existing `to` merges, "" removes the group. */
  "core.party.rename_group": CapabilitySpec<{ from: string; to: string }, { ok: boolean; count: number }>;
  "core.party.photo": CapabilitySpec<{ id: string }, { data_url: string | null }>;
  /** A picture of at most 1280 px as base64; null removes it. */
  "core.party.set_photo": CapabilitySpec<
    { id: string; photo: { name: string; content_type: string; data_base64: string } | null },
    { ok: boolean; has_photo: boolean }
  >;
  "core.party.calls": CapabilitySpec<{ id: string }, PartyCall[]>;
  "core.party.add_call": CapabilitySpec<
    { id: string; date: IsoDate; request: string; result: string; promised_on?: IsoDate },
    PartyCall
  >;
  "core.party.delete_call": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.pos.terminals": CapabilitySpec<Empty, PosTerminalRow[]>;
  "core.pos.terminal_save": CapabilitySpec<
    {
      id?: string;
      code: string;
      label: string;
      adapter: string;
      link?: "lan" | "serial" | "none";
      host?: string;
      port?: string;
      serial_port?: string;
      terminal_id: string;
      cash_account_id: string;
      active?: boolean;
      note?: string;
    },
    PosTerminalRow
  >;
  "core.pos.charge": CapabilitySpec<
    {
      terminal_id: string;
      party_id?: string;
      amount_minor: string;
      /** Currency code of the amount; absent = the terminal account's own currency. Another code is rejected. */
      unit?: string;
      invoice_id?: string;
      date?: IsoDate;
      scenario?: string;
    },
    PosAttempt
  >;
  "core.pos.poll": CapabilitySpec<{ id: string }, PosAttempt>;
  "core.pos.cancel": CapabilitySpec<{ id: string }, PosAttempt>;
  "core.pos.attempts": CapabilitySpec<{ state?: PosState; terminal_id?: string; date?: IsoDate }, PosAttempt[]>;
  "core.pos.log": CapabilitySpec<{ attempt_id?: string }, PosLogRow[]>;
  "core.pos.settlement": CapabilitySpec<
    { date?: IsoDate; terminal_id?: string; bank_total_minor?: string },
    PosSettlement
  >;
  "core.paylink.providers": CapabilitySpec<{ kind?: PayKind }, PayProvider[]>;
  "core.paylink.provider_save": CapabilitySpec<
    {
      id?: string;
      code: string;
      label: string;
      kind: PayKind;
      adapter: string;
      cash_account_id: string;
      device?: string;
      fee_bp?: string;
      active?: boolean;
      note?: string;
    },
    PayProvider
  >;
  "core.paylink.start": CapabilitySpec<
    {
      provider_id: string;
      amount_minor: string;
      unit?: string;
      date: IsoDate;
      party_id?: string;
      device?: string;
      note?: string;
    },
    PayTxn
  >;
  "core.paylink.settle": CapabilitySpec<
    {
      id: string;
      outcome: "approved" | "declined" | "cancelled";
      tracking_code?: string;
      slip_ref?: string;
      reason?: string;
      post?: boolean;
      party_id?: string;
    },
    PayTxn
  >;
  "core.paylink.list": CapabilitySpec<{ kind?: PayKind; state?: PayState }, PayTxn[]>;
  "core.club.rules": CapabilitySpec<Empty, ClubRule>;
  "core.club.rules_save": CapabilitySpec<
    { enabled: boolean; earn_per: string; redeem_per?: string; notify?: boolean; levels: ClubLevel[] },
    ClubRule
  >;
  "core.club.status": CapabilitySpec<{ id: string }, ClubStatus>;
  "core.club.award": CapabilitySpec<
    { id: string; amount_minor: string; date?: IsoDate; note?: string },
    { awarded: string }
  >;
  "core.club.members": CapabilitySpec<Empty, ClubMember[]>;
  "core.club.points": CapabilitySpec<{ id: string }, ClubPoints>;
  "core.club.add_points": CapabilitySpec<{ id: string; points: string; date: IsoDate; note: string }, ClubPoints>;
  "core.party.set_card": CapabilitySpec<{ id: string; card_id: string }, { ok: boolean; card_id: string }>;
  "core.einvoice.settings": CapabilitySpec<Empty, EInvoiceSettings>;
  "core.einvoice.set_settings": CapabilitySpec<
    {
      memory_id: string;
      economic_code: string;
      test_mode?: boolean;
      private_key_ref?: string;
      certificate_ref?: string;
    },
    { ok: boolean }
  >;
  "core.einvoice.send": CapabilitySpec<{ id?: string; invoice_id?: string }, EInvoiceSendResult>;
  "core.einvoice.inquire": CapabilitySpec<{ id: string }, EInvoiceSendResult>;
  "core.einvoice.retry": CapabilitySpec<{ id: string }, EInvoiceSendResult>;
  /** Correct (2), cancel (3) or return (4) an accepted submission; fake gateway only. */
  "core.einvoice.correct": CapabilitySpec<{ id: string; ins: 2 | 3 | 4 }, EInvoiceSendResult>;
  "core.einvoice.events": CapabilitySpec<{ id: string }, { events: EInvoiceEvent[] }>;
  "core.einvoice.list": CapabilitySpec<Empty, { rows: EInvoice[]; waiting: EInvoiceWaiting[] }>;
  "core.einvoice.queue": CapabilitySpec<{ invoice_id: string }, EInvoice>;
  "core.einvoice.set_status": CapabilitySpec<
    { id: string; status: Exclude<EInvoiceStatus, "queued">; reference?: string; message?: string },
    { ok: boolean }
  >;
  "core.einvoice.payload": CapabilitySpec<{ id: string }, { file_name: string; data: unknown }>;
  "core.sms.list": CapabilitySpec<Empty, SmsMessage[]>;
  "core.sms.queue": CapabilitySpec<{ party_id: string; body: string }, SmsMessage>;
  "core.sms.set_status": CapabilitySpec<{ id: string; status: "sent" | "cancelled" }, { ok: boolean }>;
  /** The saved message of one kind (default balance); empty = the built-in text. */
  "core.sms.template": CapabilitySpec<{ kind?: SmsKind }, { body: string }>;
  "core.sms.set_template": CapabilitySpec<{ kind?: SmsKind; body: string }, { ok: boolean }>;
  "core.sms.config": CapabilitySpec<Empty, SmsConfig>;
  /** An empty or missing `key` keeps the saved one. */
  "core.sms.config_save": CapabilitySpec<
    Partial<Omit<SmsConfig, "key_hint" | "ready">> & { key?: string; clear_key?: boolean },
    SmsConfig
  >;
  "core.sms.events": CapabilitySpec<Empty, SmsEvent[]>;
  "core.sms.event_save": CapabilitySpec<
    { key: SmsEventKey; on: boolean; body: string; pattern: string; slots?: Record<string, SmsWord> },
    { ok: boolean }
  >;
  "core.sms.preview": CapabilitySpec<{ key: SmsEventKey; body: string }, { text: string }>;
  "core.sms.log": CapabilitySpec<
    { status?: "waiting" | "sent" | "failed"; offset?: number; limit?: number },
    { rows: SmsLogRow[]; total: number }
  >;
  /** Writes the messages that are due now and sends the waiting ones. */
  "core.sms.sweep": CapabilitySpec<Empty, { created: number; sent: number; failed: number }>;
  "core.sms.send": CapabilitySpec<{ id: string }, { status: SmsMessage["status"] }>;
  /** With `key`, that event's own text or pattern is sent, filled with example values. */
  "core.sms.test": CapabilitySpec<
    { phone: string; key?: SmsEventKey },
    { status: "sent" | "failed"; error: string; answer: string }
  >;
  "core.sms.catalog": CapabilitySpec<Empty, SmsCatalog>;
  "core.sms.opt_state": CapabilitySpec<{ party_id: string }, { off: boolean }>;
  "core.sms.opt_out": CapabilitySpec<{ party_id: string; off: boolean }, { ok: boolean }>;
  /** A backup kept on the server or computer, next to the automatic ones. */
  "core.backup.keep": CapabilitySpec<Empty, { written: boolean; file_name?: string }>;
  "core.backup.history": CapabilitySpec<Empty, { rows: BackupEvent[] }>;
  /** The second folder of the Windows program (a USB stick, a synced folder); empty = none. */
  "core.backup.mirror": CapabilitySpec<{ folder?: string }, { available: boolean; folder: string; error: string }>;
  "core.item.list": CapabilitySpec<Empty, Item[]>;
  "core.item.create": CapabilitySpec<ItemInput, Item>;
  "core.item.update": CapabilitySpec<
    Omit<ItemInput, "cost_rate" | "opening_qty" | "warehouse_id"> & {
      id: string;
      active?: boolean;
      buy_price_minor?: IntStr;
    },
    Item
  >;
  "core.stock.moves": CapabilitySpec<StockMoveQuery, StockMove[]>;
  "core.stock.levels": CapabilitySpec<Empty, StockLevel[]>;
  "core.warehouse.list": CapabilitySpec<Empty, Warehouse[]>;
  "core.warehouse.save": CapabilitySpec<WarehouseInput, { id: string }>;
  "core.stocktransfer.list": CapabilitySpec<Empty, StockTransfer[]>;
  "core.stocktransfer.save": CapabilitySpec<StockTransferInput, { id: string; number: string }>;
  "core.stocktransfer.void": CapabilitySpec<{ id: string; reason: string }, { ok: boolean }>;
  "core.invoice.list": CapabilitySpec<{ kind: InvoiceKind }, InvoiceSummary[]>;
  "core.invoice.page": CapabilitySpec<InvoicePageQuery, InvoicePage>;
  "core.invoice.get": CapabilitySpec<{ id: string }, Invoice>;
  "core.invoice.save": CapabilitySpec<InvoiceDraft, Done>;
  /**
   * `with_payments` cancels the payments too. `keep_payments` (Sales & Inventory) leaves them as the contact's credit;
   * a customer without a name has no account for that and is refused (`invoice.void.walk_in`).
   */
  "core.invoice.void": CapabilitySpec<
    { id: string; reason?: string; with_payments?: boolean; keep_payments?: boolean },
    Done
  >;
  /** Posts a draft (proforma); returns a posted, unpaid invoice to a new draft. */
  "core.invoice.deliver": CapabilitySpec<{ id: string; date?: IsoDate }, Done>;
  "core.invoice.set_receiver": CapabilitySpec<{ id: string; name: string }, Done>;
  /** Changes the notes of an invoice in any state (TP-094); no accounting effect. */
  "core.invoice.describe": CapabilitySpec<{ id: string; notes: string }, { ok: boolean }>;
  "core.invoice.convert": CapabilitySpec<
    {
      id: string;
      over_limit_ok?: boolean;
      payments?: InvoiceTender[];
      party_id?: string;
      date?: IsoDate;
      due_date?: IsoDate;
      rate?: string;
      rate_source?: string;
      rate_at?: string;
    },
    Done
  >;
  "core.money.accounts": CapabilitySpec<{ all?: boolean }, MoneyAccount[]>;
  "core.money.account_save": CapabilitySpec<CashAccountInput, { id: string }>;
  /** Only a box or bank that nothing ever named; anything else is switched off instead. */
  "core.money.account_delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.bank.list": CapabilitySpec<{ all?: boolean }, Bank[]>;
  "core.bank.save": CapabilitySpec<BankInput, { id: string }>;
  "core.transfer.save": CapabilitySpec<TransferInput, Done>;
  "core.money.list": CapabilitySpec<Empty, PaymentDoc[]>;
  "core.money.page": CapabilitySpec<ShopMoneyQuery, ShopMoneyPage>;
  /** The documents that already carry a transfer reference, however it was punctuated. */
  "core.money.by_reference": CapabilitySpec<{ reference: string }, { number: string; reference: string }[]>;
  /** Receive or pay, settling invoices oldest first; `replaces` corrects a saved one. */
  "core.money.record": CapabilitySpec<ShopPaymentInput, Done & { ids: string[] }>;
  "core.transfer.void": CapabilitySpec<{ id: string; date: IsoDate; reason?: string }, { ok: boolean }>;
  "core.expense.page": CapabilitySpec<ShopExpenseQuery, ShopExpensePage>;
  "core.cashcount.day": CapabilitySpec<Empty, CashDay>;
  "core.exchange.position": CapabilitySpec<Empty, ExchangePosition>;
  "core.fx.revalue_preview": CapabilitySpec<RevalueInput, RevaluePreview>;
  /** Posts the unrealised exchange gain or loss as a reversible document. */
  "core.fx.revalue": CapabilitySpec<RevalueInput, RevaluePreview & { id: string; number: string }>;
  "core.money.save": CapabilitySpec<PaymentInput, Done>;
  "core.document.list": CapabilitySpec<{ number?: string; opening?: boolean }, DocumentRow[]>;
  "core.account.list": CapabilitySpec<Empty, Account[]>;
  "core.account.save": CapabilitySpec<AccountInput, { id: string }>;
  "core.currency.list": CapabilitySpec<Empty, Currency[]>;
  "core.currency.save": CapabilitySpec<CurrencyInput, { id: string }>;
  "core.ledger.get": CapabilitySpec<{ account_id: string }, LedgerLine[]>;
  "core.journal.draft_list": CapabilitySpec<Empty, JournalDraft[]>;
  "core.journal.draft_save": CapabilitySpec<
    { id?: string; version?: number; date: IsoDate; memo: string; lines: Partial<JournalLineInput>[] },
    { id: string; version: number }
  >;
  "core.journal.draft_post": CapabilitySpec<{ id: string }, Done>;
  "core.journal.draft_delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.ledger.page": CapabilitySpec<
    {
      account_id: string;
      from?: string;
      to?: string;
      search?: string;
      offset?: number;
      limit?: number;
      /** `offset` counts back from the newest line; the rows still come oldest first. */
      latest?: boolean;
    },
    LedgerPage
  >;
  "core.journal.post": CapabilitySpec<JournalInput, Done>;
  "core.journal.approve": CapabilitySpec<
    { entry_ids?: string[]; all?: boolean },
    { approved: number; skipped: number }
  >;
  /** Refuse a manual entry held for approval; a document's entry is refused by voiding the document. */
  "core.journal.reject": CapabilitySpec<{ entry_id: string; reason?: string }, { ok: boolean }>;
  "core.journal.reverse": CapabilitySpec<{ entry_id: string; date: IsoDate; reason?: string }, Done>;
  "core.journal.get": CapabilitySpec<{ entry_id: string }, JournalDetail>;
  "core.payment.void": CapabilitySpec<{ id: string; date: IsoDate; reason?: string }, { ok: boolean }>;
  "core.opening.post": CapabilitySpec<OpeningInput, Done>;
  "core.report.run": CapabilitySpec<
    { id: string; from: IsoDate; to: IsoDate; calendar?: "gregorian" | "jalali" },
    ReportResult
  >;
  "core.inbox.list": CapabilitySpec<Empty, InboxItem[]>;
  "core.inbox.resolve": CapabilitySpec<{ id: string; decision: "done" | "rejected" }, { ok: boolean }>;
  /** Bulk "approve all rule matches": resolves every open approval item of one rule code. */
  "core.inbox.resolve_many": CapabilitySpec<
    { code: string; decision: "done" | "rejected" },
    { ok: boolean; resolved: number }
  >;
  "core.audit.list": CapabilitySpec<AuditQuery, AuditPage>;
  "core.settings.get": CapabilitySpec<Empty, Settings>;
  "core.art.get": CapabilitySpec<Empty, CompanyArt>;
  "core.art.save": CapabilitySpec<{ kind: keyof CompanyArt; data: string }, { ok: boolean }>;
  "core.settings.save": CapabilitySpec<SettingsPatch, { ok: boolean }>;
  /** Sign another device out: its session is revoked server-side. */
  "core.device.revoke": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.backup.run": CapabilitySpec<{ password?: string; label?: string }, BackupFile>;
  /** Full foldered Excel export: one workbook per model (zip for web, files for the desktop folder). */
  "core.excel.export": CapabilitySpec<
    { locale?: string; calendar?: string; as?: "zip" | "files"; models?: string[] },
    ExcelExport
  >;
  /** Excel live sync (X3): read a workbook of our export, stage its changes against the app (nothing is written). */
  "core.excel.ingest": CapabilitySpec<{ bytes_b64: string; file_name?: string }, ExcelChangesetDetail>;
  "core.excel.changeset.get": CapabilitySpec<{ changeset_id: string }, ExcelChangesetDetail>;
  "core.excel.changeset.list": CapabilitySpec<Empty, { changesets: ExcelChangeset[] }>;
  /** Apply the reviewed changes; `rows` omitted = every change the review pre-selected. */
  "core.excel.apply": CapabilitySpec<
    { changeset_id: string; rows?: ExcelApplyRow[]; confirm_removals?: boolean },
    ExcelApplyResult
  >;
  "core.excel.undo": CapabilitySpec<{ changeset_id: string }, ExcelUndoResult>;
  /** The rate of one currency for a day (company table), or a live fetch from `source`. */
  "core.rate.quote": CapabilitySpec<{ unit: string; date?: IsoDate; live?: boolean; source?: string }, RateQuote>;
  /** Save the rate of one currency for a day in the company table (inline "set rate"). */
  "core.rate.set": CapabilitySpec<{ code: string; rate: string; date?: IsoDate }, { ok: boolean }>;
  "core.rates.fetch": CapabilitySpec<Record<string, never>, { ok: boolean; missing: string[]; source: string }>;
  "core.backup.get": CapabilitySpec<{ name: string }, { file_name: string; content: string }>;
  "core.backup.check": CapabilitySpec<{ content: string; password?: string }, BackupCheck>;
  "core.backup.restore": CapabilitySpec<
    { content: string; password?: string; confirm: string; accept_unverified?: boolean },
    RestoreResult
  >;
  /** Read the file of another program (base64, may be gzip); nothing is written. */
  "core.zhmeryar.read": CapabilitySpec<{ data: string }, { token: string; shops: ImportShop[] }>;
  /** Start taking over one shop of that file: all of it or nothing. */
  "core.zhmeryar.commit": CapabilitySpec<
    { token: string; shop_id: string; rate?: string; accept?: boolean; unknown_name?: string },
    { ok: boolean }
  >;
  "core.zhmeryar.status": CapabilitySpec<{ token: string }, ImportStatus>;
  /** The people the imports found, with the job suggested for each; owner and admin only. */
  "core.zhmeryar.staff": CapabilitySpec<
    Record<string, never>,
    { items: { name: string; email: string | null; role: "manager" | "storekeeper" }[] }
  >;
  /** A one-time code for that email address, shown once (7 days). */
  "core.member.invite": CapabilitySpec<{ email: string; roles: string[] }, { token: string }>;
  /** An admin sets a new password for a member who belongs to this workspace only. */
  "core.member.password": CapabilitySpec<{ user_id: string; new_password: string }, { ok: boolean }>;
  "core.account.password": CapabilitySpec<{ current_password: string; new_password: string }, { ok: boolean }>;
  /** Second sign-in step (authenticator app) of the own login. */
  "core.account.totp": CapabilitySpec<Empty, { enabled: boolean; recovery_left: number }>;
  "core.account.totp_setup": CapabilitySpec<{ current_password: string }, { secret: string; otpauth_url: string }>;
  /** The recovery codes are shown this once. */
  "core.account.totp_enable": CapabilitySpec<{ code: string }, { recovery_codes: string[] }>;
  "core.account.totp_disable": CapabilitySpec<{ current_password: string; code: string }, { ok: boolean }>;
  /** The companies (workspaces) this login belongs to; `current` is the open one. */
  "core.company.list": CapabilitySpec<{ include_archived?: boolean } | Empty, CompanyEntry[]>;
  /** Hide (or bring back) a company; nothing is deleted. The open company cannot be archived. */
  "core.company.archive": CapabilitySpec<{ slug: string; archived: boolean }, { ok: boolean }>;
  /** A new empty company owned by this login (a test company is just a company with a test name). */
  "core.company.create": CapabilitySpec<CompanyCreateInput, { slug: string; name: string }>;
  /** Make another company the open one; the screen reloads afterwards. */
  "core.company.switch": CapabilitySpec<{ slug: string }, { ok: boolean }>;
  "core.cheque.list": CapabilitySpec<Empty, Cheque[]>;
  "core.cheque.status": CapabilitySpec<{ id: string; status: ChequeStatus }, { ok: boolean }>;
  "core.cheque.endorse": CapabilitySpec<{ id: string; party_id: string; date: IsoDate }, { ok: boolean }>;
  "core.instalment.list": CapabilitySpec<{ date?: IsoDate }, InstalmentPlan[]>;
  "core.instalment.due": CapabilitySpec<
    { date?: IsoDate; days?: number; party_id?: string },
    { overdue: InstalmentDue[]; upcoming: InstalmentDue[] }
  >;
  "core.instalment.create": CapabilitySpec<InstalmentDraft, { id: string }>;
  "core.instalment.pay": CapabilitySpec<
    {
      id: string;
      account_id: string;
      date: IsoDate;
      fee_minor?: IntStr;
      discount_minor?: IntStr;
      /** Less than what is left of the principal records a partial receipt. */
      amount_minor?: IntStr;
    },
    Done
  >;
  "core.instalment.cancel": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "core.instalment.reminder_settings": CapabilitySpec<Empty, InstalmentReminderRule>;
  "core.instalment.reminder_save": CapabilitySpec<{ enabled: boolean; days: IntStr }, InstalmentReminderRule>;
  "core.instalment.reminder_send": CapabilitySpec<{ date?: IsoDate }, InstalmentReminderRun>;
  "core.transfer_read.list": CapabilitySpec<Empty, TransferRequest[]>;
  "core.transfer_read.create": CapabilitySpec<TransferRequestDraft, { id: string }>;
  "core.transfer_read.assign": CapabilitySpec<
    { request_id: string; party_id: string; amount_minor: IntStr; date: IsoDate },
    { id: string }
  >;
  "core.transfer_read.announce": CapabilitySpec<
    { request_id: string; party_id: string; amount_minor: IntStr; tracking_code: string; date: IsoDate },
    { id: string }
  >;
  "core.transfer_read.cancel": CapabilitySpec<
    { request_id: string; party_id: string; date: IsoDate; amount_minor?: IntStr },
    { ok: boolean }
  >;
  "core.transfer_read.correct": CapabilitySpec<
    { id: string; party_id: string; amount_minor: IntStr; tracking_code: string; date: IsoDate },
    { id: string }
  >;
  "core.transfer_read.void": CapabilitySpec<{ id: string; date: IsoDate; reason?: string }, { ok: boolean }>;
  "core.bankrec.get": CapabilitySpec<{ account_id: string }, BankRec>;
  "core.bankrec.match": CapabilitySpec<{ statement_id: string; book_id: string | null }, { ok: boolean }>;
  "core.cashcount.setup": CapabilitySpec<Empty, CashCountSetup>;
  "core.cashcount.save": CapabilitySpec<{ counted_minor: IntStr; note: string; account_id?: string }, Done>;
  "core.stockcount.get": CapabilitySpec<{ warehouse_id?: string }, StockCount>;
  "core.stockcount.save": CapabilitySpec<
    { lines: { item_id: string; counted: DecStr | null }[]; post: boolean; warehouse_id?: string },
    { ok: boolean }
  >;
  "core.stockcount.list": CapabilitySpec<Empty, StockCountSummary[]>;
  /** Correct the stock of one item (damage, a gift, a mistake) without a full count. */
  "core.stockcount.quick": CapabilitySpec<
    {
      item_id: string;
      change?: DecStr;
      counted?: DecStr;
      warehouse_id?: string;
      reason?: string;
      date?: IsoDate;
      unit_cost_minor?: IntStr;
    },
    { ok: boolean; id: string; number: string }
  >;
  "core.close.get": CapabilitySpec<Empty, CloseState>;
  "core.close.day": CapabilitySpec<Empty, { ok: boolean; next_date: IsoDate }>;
  /** Owner only: reopens the latest closed day. */
  "core.close.unlock": CapabilitySpec<Empty, { ok: boolean; lock_date: IsoDate | null }>;
  /** Void a gold document (fixing, wholesale, intake, sale) by its documents-list id; posts a reversing entry. */
  "core.document.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  /** Posts the closing entry: income and expense up to `date` move to retained earnings. */
  "core.close.year": CapabilitySpec<{ date: IsoDate }, Done>;
  "core.years.list": CapabilitySpec<Empty, FiscalYears>;
  "core.years.close": CapabilitySpec<{ date: IsoDate }, { ok: boolean; number: string | null }>;
  "core.close.period": CapabilitySpec<{ month: IsoDate; status: "closed" | "locked" }, { ok: boolean }>;
  "core.import.preview": CapabilitySpec<{ target: "parties" | "items"; text: string }, ImportPreview>;
  "core.import.commit": CapabilitySpec<{ target: "parties" | "items"; text: string }, { imported: number }>;
  "core.assistant.ask": CapabilitySpec<{ question: string }, AssistantAnswer>;
  "core.ai.chat": CapabilitySpec<{ message: string; locale: string; history: AiChatTurn[] }, AiChatReply>;
  "core.ai.parse": CapabilitySpec<{ text: string; locale_hint?: string }, AiParse>;
  "core.ai.purchase.read": CapabilitySpec<
    { image: string },
    {
      supplier: string | null;
      currency: "toman" | "rial" | null;
      lines: { name: string; qty: string; price: string | null }[];
    }
  >;
  "core.ai.draft.list": CapabilitySpec<
    { state?: "open" | "confirmed" | "discarded" | "any" },
    { drafts: AiDraftRow[] }
  >;
  "core.ai.draft.preview": CapabilitySpec<{ draft_id: string }, AiDraftPreview>;
  "core.ai.draft.confirm": CapabilitySpec<
    { draft_id: string; expected_version?: number; user_said_yes?: boolean },
    { draft_id: string; state: "confirmed"; replayed: boolean; result: unknown }
  >;
  "core.ai.draft.discard": CapabilitySpec<
    { draft_id: string; reason?: string },
    { draft_id: string; state: "discarded" }
  >;
  "core.ai.settings.get": CapabilitySpec<Empty, { settings: AiSettings }>;
  "core.ai.settings.save": CapabilitySpec<{ settings: Partial<AiSettings> }, { settings: AiSettings }>;
  "core.ai.providers.get": CapabilitySpec<Empty, AiProvidersView>;
  "core.ai.key.set": CapabilitySpec<{ provider: string; key: string }, { provider: string; has_key: boolean }>;
  "core.secret.set": CapabilitySpec<{ slot: string; value: string }, { slots: Record<string, boolean> }>;
  "core.secret.status": CapabilitySpec<Record<string, never>, { slots: Record<string, boolean> }>;
  "core.ai.key.delete": CapabilitySpec<{ provider: string }, { provider: string; has_key: boolean }>;
  "core.ai.provider.test": CapabilitySpec<{ provider: string }, AiProviderTest>;
}
