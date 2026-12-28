/** DRAFT-CONTRACT (gold module, v0.1 web UI). Weights are grams as DecStr. */
import type { CapabilityMap, CapabilitySpec, DecStr, IntStr, IsoDate, Money } from "@sarbast/client-core/contract";

export type Karat = 24 | 22 | 21 | 18;

export interface KaratRate {
  karat: Karat;
  /** Price of one gram we pay (buy) and charge (sell). */
  buy: Money;
  sell: Money;
}

/** Daily per-gram rate of fine silver or platinum. */
export interface MetalRate {
  metal: "silver" | "platinum";
  buy: Money;
  sell: Money;
}

export interface GoldRateToday {
  date: IsoDate;
  karats: KaratRate[];
  /** Only the metals whose rate was ever set. */
  metals: MetalRate[];
  /** Unix time in milliseconds, as IntStr. */
  as_of_ms: IntStr;
  /** Market quote for one mithqal of 21k, shown in the header. */
  mithqal_21: Money;
  change_pct: DecStr;
}

export type GoldTagKind = "plain" | "stones" | "jewel";

export interface GoldTag {
  id: string;
  tag: string;
  name: string;
  category: string;
  karat: Karat;
  weight: DecStr;
  wage_mode: "per_gram" | "fixed" | "percent";
  wage: Money;
  /** Making charge as a percent of the metal value, for the percent mode. */
  wage_percent?: DecStr;
  /** What the piece cost the shop. */
  cost?: Money;
  /** Grams of stones; `weight` stays net of them. */
  stone_weight?: DecStr;
  /** One base design that many pieces are made from. */
  base_code?: string;
  /** Pieces the tag stands for. */
  count?: number;
  stone: Money;
  status: "in_stock" | "sold" | "consigned_out" | "consigned_in" | "broken" | "label_only" | "in_repair";
  /** Net weight when the piece went to repair. */
  repair_before?: DecStr | null;
  repair_note?: string;
  /** Loose stones set in the piece. */
  stones?: { stone: string; carats: DecStr }[];
  has_photo?: boolean;
  rfid?: string | null;
  kind?: GoldTagKind;
  colour?: string;
  size?: string;
  showcase?: string;
  section?: string;
  exit_date?: string | null;
  maker?: string;
  /** The gold item this piece was made from (SB-59). */
  item_code?: string;
  /** Identity card: base name, sale code, note and metal (Tahesab TKAR_PIC). */
  base_name?: string;
  sale_code?: string;
  note?: string;
  metal?: GoldTagMetal;
  base_weight?: DecStr;
  gold_pct_sale?: DecStr;
  gold_pct_base?: DecStr;
  factor?: DecStr;
  printed_price?: Money;
  base_wage?: Money;
}

export type GoldTagMetal = "gold" | "platinum" | "silver";

/** A piece as typed at intake or correction. An empty tag code is numbered by the server. */
export interface GoldTagInput {
  tag?: string;
  name: string;
  category: string;
  karat: Karat;
  weight: DecStr;
  wage_mode: GoldTag["wage_mode"];
  wage_minor: IntStr;
  stone_minor: IntStr;
  wage_percent?: DecStr;
  cost_minor?: IntStr;
  stone_weight?: DecStr;
  base_code?: string;
  count?: number;
  kind?: GoldTagKind;
  colour?: string;
  size?: string;
  showcase?: string;
  section?: string;
  maker?: string;
  base_name?: string;
  sale_code?: string;
  note?: string;
  metal?: GoldTagMetal;
  base_weight?: DecStr;
  gold_pct_sale?: DecStr;
  gold_pct_base?: DecStr;
  factor?: DecStr;
  printed_price_minor?: IntStr;
  base_wage_minor?: IntStr;
}

export interface GoldTagBatch {
  id: string;
  number: string;
  date: string;
  /** The supplier; null for opening stock. */
  party: string | null;
  state: string;
  count: number;
  weight: DecStr;
  fine: DecStr;
  wage_minor: IntStr;
  tags: string[];
}

export interface TagDoc {
  id: string;
  number: string;
  date: string;
  /** The showcase moved to or counted; empty for the whole shop. */
  place: string;
  person: string;
  pieces: number;
  missing: number;
}

export interface TagCountLine {
  tag: string;
  name: string;
  showcase: string;
  status: GoldTag["status"] | "unknown";
}

export interface TagCountResult {
  id: string;
  number: string;
  expected: number;
  found: number;
  missing: TagCountLine[];
  /** Scanned but not expected there: elsewhere, gone or unknown. */
  extra: TagCountLine[];
}

export interface CounterLine {
  /** Missing on a silver or platinum line (sold by weight, no tag). */
  tag_id?: string;
  weight: DecStr;
  karat?: Karat;
  metal?: "gold" | "silver" | "platinum";
  /** Per mille of a silver or platinum line. */
  fineness?: DecStr;
  rate_minor: IntStr;
  wage_minor: IntStr;
  stone_minor: IntStr;
  discount_minor: IntStr;
  /** The seller's profit on a tagged piece, charged above the wage. */
  profit_minor?: IntStr;
}

export interface TradeIn {
  weight: DecStr;
  karat: Karat;
  deduction_pct: DecStr;
  value_minor: IntStr;
}

export interface CounterPayment {
  method: "cash" | "card" | "transfer";
  amount_minor: IntStr;
  /** Money account (cash box, bank or POS) it lands in; empty = the default one. */
  account_id?: string;
}

export interface CounterSale {
  party_id: string | null;
  lines: CounterLine[];
  trade_ins: TradeIn[];
  payments: CounterPayment[];
  /** Off the whole bill after VAT. */
  discount_minor?: IntStr;
  tax_exempt?: boolean;
  /** With a customer, "change" hands an overpayment back; otherwise it stays on their account. */
  excess?: "account" | "change";
  /** The sale day (YYYY-MM-DD): the shop's working day, so back-dated sales land on the right day. */
  date?: string;
}

export interface UnfixedPosition {
  party_id: string;
  party_name: string;
  /** Grams of 21k; positive = the party owes us gold. */
  grams_21: DecStr;
  /** Fine metal in grams, signed like `grams_21` (exact, for the whole-balance button). */
  fine?: DecStr;
  since: IsoDate;
}

export interface Fixing {
  id: string;
  date: IsoDate;
  party_name: string;
  grams_21: DecStr;
  /** Document number (posted fixings). */
  number?: string;
  /** Weight, karat and fineness exactly as entered. */
  weight?: DecStr | null;
  karat?: number | null;
  fineness?: DecStr | null;
  rate: Money;
  amount: Money;
  /** "void" once reversed. */
  state?: string;
}

export interface Consignment {
  id: string;
  date: IsoDate;
  party_name: string;
  direction: "in" | "out";
  pieces: number;
  weight: DecStr;
  status: "open" | "returned" | "settled";
}

export interface FixingBook {
  unfixed: UnfixedPosition[];
  fixings: Fixing[];
  consignments: Consignment[];
}

export interface Wholesaler {
  id: string;
  name: string;
  city: string;
  /** Grams of 21k; positive = they owe us gold. */
  gold_21: DecStr;
  cash: Money;
  last_tx: IsoDate;
}

export interface WholesaleTx {
  party_id: string;
  direction: "issue" | "receive";
  weight: DecStr;
  karat: Karat;
  wage_minor: IntStr;
  note: string;
  over_limit_ok?: boolean;
  tax_exempt?: boolean;
  /** Wage currency code (defaults to base) and its rate to base. */
  unit?: string;
  fx_rate?: string;
  rate_source?: "manual" | "table" | "market";
  accept_stale?: boolean;
}

export type VoucherKind =
  | "gold_in"
  | "gold_out"
  | "money_in"
  | "money_out"
  | "buy"
  | "sell"
  /** Our claim on the party / our debt to them, as a weight carried forward. */
  | "claim"
  | "debt"
  /** The same as money. */
  | "claim_money"
  | "debt_money"
  /** A weight difference added to or forgiven from what the party owes. */
  | "weight_gain"
  | "weight_loss"
  /** The party's money balance turned into a weight balance at `rate_minor`. */
  | "to_weight"
  /** A cheque handed in / handed out: filed as a real cheque through the money cheque flow (D19). */
  | "cheque_in"
  | "cheque_out"
  /** A held cheque given back or reported bad (found by `cheque_number`). */
  | "cheque_return"
  | "note";

/** What a weighed line is made of; each metal is its own ledger unit. */
export type Metal = "gold" | "silver" | "platinum";
/** One line of the gold voucher; which fields count depends on `kind`. */
export interface VoucherLine {
  kind: VoucherKind;
  weight?: DecStr;
  /** Gold when absent. */
  metal?: Metal;
  /** Gold only. */
  karat?: Karat;
  /** Per mille, e.g. "925". Silver and platinum always; for gold an assay result instead of the karat. */
  fineness?: DecStr;
  /** Plastic or thread weighed with the metal; `weight - tare` is the metal. */
  tare?: DecStr;
  /** True when the weight was taken from the connected scale, not typed. */
  from_scale?: boolean;
  /** Buy and sell: grams that move but are not charged. */
  discount_weight?: DecStr;
  /** The lab slip or melt number of an assayed piece. */
  assay_ref?: string;
  /** The made-goods item (item master code) this line is about. */
  item_code?: string;
  wage_minor?: IntStr;
  /** Price per gram of the weighed metal (buy and sell). */
  rate_minor?: IntStr;
  amount_minor?: IntStr;
  account_id?: string;
  /** Transfer: this party takes the other side instead of our stock or cash. */
  third_party_id?: string;
  /** Third-party money line: the currency of the amount (default: the base currency). */
  unit?: string;
  /** Third-party money line in a foreign currency: the agreed base-currency value (default: the day's rate). */
  base_minor?: IntStr;
  /** Same as `unit`, by id; the server accepts either. */
  unit_id?: string;
  /**
   * Buy and sell in a foreign `unit`: `amount_minor` is the total in that unit and `rate` is
   * the base-currency value of one unit. Absent: the server takes the company rate table.
   */
  rate?: DecStr;
  /** Where `rate` came from: typed by hand, the rate table, or the live market. */
  rate_source?: "manual" | "table" | "market";
  /** Post although the table rate is older than the company stale limit (server answers `rate_stale` otherwise). */
  accept_stale?: boolean;
  note?: string;
  /** The Tahesab sub-type (tab radio) this line was entered under, e.g. "melted" or "cheque_in". */
  op?: string;
  /** Extra Tahesab inputs of that sub-type (lab name, packet no, cheque no, bank ...), text only. */
  extra?: Record<string, string>;
  /** Cheque lines: the number on the cheque, its issuing bank and its due date (ISO). */
  cheque_number?: string;
  cheque_bank?: string;
  cheque_due_date?: string;
}

/** The voucher header of the Tahesab entry form (account block and document block). */
export interface VoucherHeader {
  /** Tahesab document type (direction), e.g. "in" or "out". */
  direction?: string;
  /** Who took delivery (گيرنده). */
  receiver?: string;
  /** Who delivered (تحويل دهنده). */
  deliverer?: string;
  /** Currency unit of the document (نوع ارز). */
  currency?: string;
  /** Metal of the document (جنس فلز). */
  metal?: Metal;
  /** Cash box / account (صندوق). */
  cashbox?: string;
  /** Follow-up or tracking code (کد رهگیری). */
  tracking?: string;
  /** Where the foreign-currency rate of the lines came from: the day's table or typed by hand. */
  rate_source?: "market" | "manual";
}

/** A voucher kept as a draft: nothing is posted until it is posted from the drafts list. */
export interface VoucherDraft {
  id: string;
  date: IsoDate;
  party_id: string | null;
  party: string | null;
  /** The kind of each kept line, in order. */
  kinds: VoucherKind[];
  /** Effect of each kept line on the party's money balance, minor units, same order as `kinds` (positive = they owe more). */
  amounts?: IntStr[];
  note: string | null;
}

export interface Voucher {
  id: string;
  number: string;
  date: IsoDate;
  party: string | null;
  /** Effect on the party in grams of 21k; positive = they owe more. */
  metal: DecStr;
  /** The same for silver and platinum, in fine grams. */
  silver: DecStr;
  platinum: DecStr;
  money: Money;
  /** Grams of metal the weighed lines took in and gave out, as typed (not karat-converted). */
  weight_in?: DecStr;
  weight_out?: DecStr;
  /** Money of the lines priced in another currency, one entry per currency (positive = they owe more). */
  by_unit?: Money[];
  lines: number;
  void: boolean;
  /** Free description of the voucher; may be changed after posting. */
  note?: string | null;
  /** The Tahesab header and the sub-type of each line, kept for display and the edit-details dialog. */
  details?: { header?: VoucherHeader; lines: { op?: string; extra?: Record<string, string> }[] } | null;
}

/** What the closing document carries into the new period («پاکسازی اطلاعات (سند اختتامیه)»). */
export interface ClosingCarry {
  /** Customer and supplier balances (metal and money). */
  party_balances: boolean;
  /** Bank and cash account balances. */
  bank_balances: boolean;
  /** Tag (label) stock. */
  tags: boolean;
  /** Cheques still in collection. */
  cheques: boolean;
  /** Made-goods stock. */
  made_goods: boolean;
  /** Melted and miscellaneous stock. */
  melted_misc: boolean;
  /** Coin and bullion stock. */
  coin_stock: boolean;
  /** Coin and bullion account balance. */
  coin_account: boolean;
  stones: boolean;
  silver: boolean;
  platinum: boolean;
}

/** `all` = close the whole book; `tags_only` = archive only the tag section's documents. */
export type ClosingScope = "all" | "tags_only";

/** Date of the carried-forward balances: the day after the cutoff, or the head of the account (its first open day). */
export type ClosingCarryDate = "cutoff_next" | "head";

/** One closing run. Nothing is deleted: documents are archived (hidden from lists, read-only) and balances carried forward. */
export interface ClosingOptions {
  scope: ClosingScope;
  /** Documents dated on or before this day are archived. */
  cutoff: IsoDate;
  carry_date: ClosingCarryDate;
  carry: ClosingCarry;
  /** Carry only these coins (empty = every coin). */
  coin_codes: string[];
  /** Archive the documents up to the cutoff. */
  archive_documents: boolean;
  /** Archive every party and its documents without carrying balances; only allowed when all balances are zero. */
  archive_parties_no_carry: boolean;
}

export interface ClosingPreview {
  /** Documents that would be archived. */
  documents: number;
  /** Tag documents that would be archived. */
  tag_documents: number;
  parties: number;
  /** Parties with a non-zero balance that would be carried forward. */
  party_balances: number;
  /** Error codes that stop the run (empty = it can be applied). */
  blocked: string[];
}

export interface ClosingRecord {
  id: string;
  number: string;
  /** The day the closing document was made. */
  date: IsoDate;
  cutoff: IsoDate;
  scope: ClosingScope;
  archived_documents: number;
  archived_parties: number;
  /** Balance and stock lines carried into the new period. */
  carried_lines: number;
}

/** Metal the shop starts with: stock, or a party's balance when `party_id` is set. */
export interface OpeningLine {
  weight: DecStr;
  metal?: Metal;
  /** Gold only. */
  karat?: Karat;
  /** Silver and platinum: per mille. */
  fineness?: DecStr;
  party_id?: string;
  side?: "owes_us" | "we_owe";
  note?: string;
}

export interface Assay {
  id: string;
  number: string;
  date: IsoDate;
  party: string | null;
  lab: string | null;
  lab_ref: string | null;
  state: "posted" | "assayed" | "void";
  /** Grams. */
  weight: DecStr;
  /** Per mille, e.g. "741.2". */
  claimed: DecStr;
  claimed_fine: DecStr;
  purity: DecStr | null;
  fine: DecStr | null;
  loss: DecStr | null;
  /** Assayed fine weight minus the claimed one. */
  change: DecStr | null;
  /** The lab fee paid with the result, base-currency minor units. */
  fee_minor?: IntStr | null;
}

export interface AssayLab {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  party_id?: string | null;
}

export type CoinSide = "buy" | "sell" | "receive" | "deliver" | "opening";

/** A coin or bar of the catalogue; counted by number. */
export type ItemForm = "untagged" | "tagged" | "coin" | "ingot";
export type ItemMetal = "gold" | "platinum" | "silver";
export type ItemWageMode = "per_gram" | "fixed" | "percent";

/** One entry of the gold item master (SB-59): defaults only, no stock of its own. */
export interface GoldItem {
  id: string;
  code: string;
  name: string;
  note: string;
  form: ItemForm;
  metal: ItemMetal;
  group: string;
  karat: number | null;
  weight: DecStr;
  unit: "gram" | "piece";
  wage_mode: ItemWageMode;
  wage: Money;
  wage_percent: DecStr;
  stone_kind: string;
  stone_weight: DecStr;
  stone: Money;
  maker: string;
  colour: string;
  size: string;
  tax_code: string;
  barcode: string;
  coin_id: string | null;
  has_photo: boolean;
  active: boolean;
  /** Tags of this item still in stock, and their total weight in grams. */
  on_hand: number;
  on_hand_weight: DecStr;
  /** Tags ever made from this item. */
  tags: number;
}

export interface GoldItemList {
  items: GoldItem[];
  /** Tags and coins that point at no item yet. */
  unlinked: { tags: number; coins: number };
}

export interface GoldItemInput {
  id?: string;
  code: string;
  name: string;
  note?: string;
  form: ItemForm;
  metal?: ItemMetal;
  group?: string;
  karat?: number;
  weight?: DecStr;
  unit?: "gram" | "piece";
  wage_mode?: ItemWageMode;
  wage_minor?: IntStr;
  wage_percent?: DecStr;
  stone_kind?: string;
  stone_weight?: DecStr;
  stone_minor?: IntStr;
  maker?: string;
  colour?: string;
  size?: string;
  tax_code?: string;
  barcode?: string;
  coin_id?: string;
  active?: boolean;
}

/** Metal of a coin or bar (Tahesab TSEKEH_ADD: جنس فلز). */
export type CoinMetal = "gold" | "platinum" | "silver";
/** Coin or bar. */
export type CoinKind = "coin" | "bar";
/** The coin type that feeds today's coin value in the balance (نوع سکه). */
export type CoinType = "" | "full_old" | "full_new" | "half" | "quarter" | "gram";
/** How a stone's weight counts in a piece (تاثیر وزن). */
export type StoneWeightEffect = "auto" | "none" | "counts";

export interface Coin {
  id: string;
  name: string;
  /** Grams of one piece. */
  weight: DecStr;
  /** Per mille. */
  purity: DecStr;
  buy: Money;
  sell: Money;
  hidden: boolean;
  metal?: CoinMetal;
  kind?: CoinKind;
  coin_type?: CoinType;
  /** Not shown in the by-type breakdown (عدم نمایش در تفکیک). */
  hide_in_split?: boolean;
  stock: number;
  /** Weighted average cost per piece from buys and priced openings; null when unknown. */
  unit_cost: Money | null;
  stock_value: Money | null;
  /** Count by party: positive = they owe us, negative = we hold theirs. */
  holders: { party_id: string; party: string | null; count: number }[];
}

export interface CoinDoc {
  id: string;
  number: string;
  date: IsoDate;
  side: CoinSide;
  coin: string | null;
  party: string | null;
  count: number;
  total: Money;
  void: boolean;
}

export type StoneSide = "buy" | "sell" | "use" | "opening" | "set" | "unset";

/** A kind of loose stone; weighed in carats, priced per carat. */
export interface Stone {
  id: string;
  name: string;
  name_en: string;
  cut: string;
  buy: Money;
  sell: Money;
  hidden: boolean;
  /** Currency code the unit price is in (نوع ارز); empty = base currency. */
  currency?: string;
  /** Carats on hand. */
  stock: DecStr;
}

export interface StoneDoc {
  id: string;
  number: string;
  date: IsoDate;
  side: StoneSide;
  stone: string | null;
  /** Piece code, for stones set into or taken out of a piece. */
  tag?: string | null;
  party: string | null;
  carats: DecStr;
  total: Money;
  void: boolean;
  /** Pieces, size, colour, cut and the setter's fee of a registered stone (ثبت سنگ). */
  count?: number;
  size?: string;
  color?: string;
  cut?: string;
  weight_effect?: StoneWeightEffect;
  setting_fee_minor?: IntStr;
}

/** Held coins and gold of a customer, or a non-cash item; it posts nothing. */
export type GoldEInvoiceSource = "tag" | "melted" | "coin";
export type GoldEInvoiceStatus = "queued" | "sent" | "accepted" | "rejected" | "cancelled";

/** One gold sale submission for the Iran tax portal. */
export interface GoldEInvoice {
  id: string;
  source_kind: GoldEInvoiceSource;
  source_id: string;
  doc_number: string;
  kind: "original" | "cancellation";
  tax_id: string;
  status: GoldEInvoiceStatus;
  created_on: IsoDate;
  reference: string;
  message: string;
}

/** A gold sale that still has something to send. */
export interface GoldEInvoiceWaiting {
  id: string;
  source_kind: GoldEInvoiceSource;
  doc_number: string;
  date: IsoDate;
  total: Money;
  kind: "original" | "cancellation";
}

/** Quarterly trade-form figures per sale kind (TP-144). */
export interface GoldQuarterRow {
  source_kind: GoldEInvoiceSource;
  count: number;
  weight: DecStr;
  total: Money;
  tax: Money;
  queued: number;
  sent: number;
  accepted: number;
  unsent: number;
}

export interface CommitmentItem {
  id: string;
  date: IsoDate;
  direction: "buy" | "sell";
  party_id: string;
  party: string | null;
  /** Grams as a decimal string. */
  weight: DecStr;
  karat: number;
  /** Agreed price per gram of that karat. */
  rate: Money;
  /** The agreed rate as typed (decimal string), when one was given. */
  rate_decimal?: string | null;
  /** Weight times rate in the deal's unit (off-balance, not posted). */
  amount: Money;
  /** The same value in the base unit. */
  base_amount?: Money;
  unit?: string;
  fx_rate?: string | null;
  rate_source?: string | null;
  due_date: IsoDate;
  /** Negative once overdue. */
  days_to_due: number | null;
  overdue: boolean;
  note: string | null;
  settled_date: IsoDate | null;
  settled_ref: string | null;
}

export interface CommitmentInput {
  id?: string;
  direction: CommitmentItem["direction"];
  party_id: string;
  weight: DecStr;
  karat: number;
  rate_minor: IntStr;
  /** The rate as typed (decimal text); the server keeps it only when well formed. */
  rate?: string;
  due_date: IsoDate;
  date?: IsoDate;
  note?: string;
  unit?: string;
  fx_rate?: string;
  rate_source?: "manual" | "table" | "market";
  accept_stale?: boolean;
}

export interface CommitmentReport {
  as_of: IsoDate;
  open: number;
  overdue: number;
  groups: { direction: CommitmentItem["direction"]; karat: number; count: number; weight: DecStr; amount: Money }[];
}

export interface CustodyItem {
  id: string;
  date: string;
  kind: "held" | "non_cash";
  party_id: string;
  party: string | null;
  name: string;
  code: string | null;
  qty: number;
  /** Grams as a decimal string. */
  weight: string;
  to_party_id: string | null;
  to_party: string | null;
  note: string | null;
  /** Null while the item is still with us. */
  settled_date: string | null;
  has_photo: boolean;
}

export interface CustodyInput {
  id?: string;
  kind: CustodyItem["kind"];
  party_id: string;
  name: string;
  date?: string;
  code?: string;
  qty?: number;
  weight?: string;
  to_party_id?: string;
  note?: string;
}

/** One movement on a lab's melt or sample conversion account; grams as decimal strings. */
export interface ConversionLine {
  id: string;
  number: string;
  date: IsoDate;
  lab: string | null;
  account: "melt" | "sample";
  kind: "out" | "in" | "close";
  weight: DecStr;
  /** Per mille; null on a close. */
  purity: DecStr | null;
  fine: DecStr;
  note: string | null;
  void: boolean;
  /** Tahesab document type (TSANAD_TABDILAT); missing on old lines. */
  doc_type?: ConversionDocType;
  item_name?: string | null;
  qty?: string | null;
  packet_no?: string | null;
  /** The "convert to" side of the document; the ledger line above is the "from" side. */
  to_weight?: DecStr | null;
  to_purity?: DecStr | null;
  to_name?: string | null;
  to_qty?: string | null;
  /** Making fee per gram of the "to" side, minor units. */
  fee_minor?: IntStr | null;
}

/** The nine conversion documents of Tahesab. */
export type ConversionDocType =
  | "misc_to_melt_cond"
  | "misc_to_melt_assay"
  | "made_to_misc"
  | "misc_to_made"
  | "made_to_made"
  | "misc_to_misc"
  | "melt_to_misc"
  | "misc_to_melt"
  | "melt_to_melt";

export interface ConversionList {
  balances: { lab_id: string | null; lab: string | null; account: ConversionLine["account"]; balance: DecStr }[];
  lines: ConversionLine[];
}

export interface ConversionInput {
  kind: ConversionLine["kind"];
  account: ConversionLine["account"];
  lab_id?: string;
  /** A contact tagged `lab`; its lab record is made on first use. */
  lab_party_id?: string;
  weight?: string;
  purity?: string;
  date?: string;
  note?: string;
  doc_type?: ConversionDocType;
  /** Document number typed by the user (up to 6 characters); empty = next automatic number. */
  doc_number?: string;
  item_name?: string;
  qty?: string;
  packet_no?: string;
  to_weight?: string;
  to_purity?: string;
  to_name?: string;
  to_qty?: string;
  fee_minor?: IntStr;
}

/** One line of an alloy sheet: grams at a purity per mille. */
export interface AlloyLine {
  weight: DecStr;
  purity: DecStr;
}

/** A saved alloy sheet (TAYAR_KARDAN): the lines and the settings; the loads are computed from them. */
export interface AlloyDoc {
  id: string;
  number: string;
  date: IsoDate;
  lines: AlloyLine[];
  base: DecStr;
  ingot: DecStr;
  silver_share: DecStr;
  total_weight: DecStr;
}

export type PlatingColor = "yellow" | "white" | "two_tone" | "plast";

/** What a plater charges per gram for one kind of work (TJ_AAB). */
export interface PlaterFee {
  id: string;
  plater_id: string;
  plater: string;
  color: PlatingColor;
  fee: Money;
}

/** A plating kind; charged per piece or per gram. */
export interface Plating {
  id: string;
  name: string;
  basis: "piece" | "gram";
  price: Money;
  cost: Money;
  hidden: boolean;
}

export interface PlatingDoc {
  id: string;
  number: string;
  date: IsoDate;
  side: "sell" | "buy";
  plating: string | null;
  party: string | null;
  /** Pieces or grams. */
  qty: DecStr;
  total: Money;
  void: boolean;
}

/** A stone or pearl price; charged per carat or per piece. */
export interface PriceItem {
  id: string;
  group: "stone" | "pearl";
  name: string;
  size: string;
  unit: "carat" | "piece";
  buy: Money;
  sell: Money;
  hidden: boolean;
}

export interface WorksheetLineInput {
  item_id: string;
  /** Carats or pieces (3 decimals). */
  qty: DecStr;
  count: number;
}

export interface WorksheetInput {
  id?: string;
  code: string;
  name: string;
  karat: Karat;
  weight: DecStr;
  lines?: WorksheetLineInput[];
  plating_id?: string;
  plating_qty?: DecStr;
  other_minor?: IntStr;
  making_mode: "fixed" | "per_gram";
  making_minor?: IntStr;
  /** Percent, e.g. "10". */
  profit_pct?: string;
  gold_profit_pct?: string;
  /** The total is rounded up to a multiple of this. */
  rounding_minor?: IntStr;
}

/** A jewel pricing sheet: its inputs and the price the server computed from them. */
export interface Worksheet {
  id: string;
  code: string;
  name: string;
  karat: Karat;
  weight: DecStr;
  unit: string;
  inputs: {
    lines: WorksheetLineInput[];
    plating_id: string | null;
    plating_qty: DecStr | null;
    other_minor: IntStr;
    making_mode: "fixed" | "per_gram";
    making_minor: IntStr;
    profit_pct: string;
    gold_profit_pct: string;
    rounding_minor: IntStr;
  };
  result: {
    lines: {
      item_id: string;
      name: string;
      size: string;
      group: "stone" | "pearl";
      unit: "carat" | "piece";
      count: number;
      qty: DecStr;
      price_minor: IntStr;
      total_minor: IntStr;
    }[];
    stone_count: number;
    rate_minor: IntStr;
    gold_minor: IntStr;
    stones_minor: IntStr;
    pearls_minor: IntStr;
    plating_minor: IntStr;
    other_minor: IntStr;
    making_minor: IntStr;
    profit_minor: IntStr;
    gold_profit_minor: IntStr;
    rounding_minor: IntStr;
    total_minor: IntStr;
  };
}

export type WorkshopSide = "issue" | "receive" | "filings" | "loss";

export interface WorkshopDoc {
  id: string;
  number: string;
  date: IsoDate;
  side: WorkshopSide;
  party: string | null;
  weight: DecStr;
  /** Per mille. */
  purity: DecStr;
  wage: Money;
  /** Workshop group and kind of work, when the document was tagged. */
  group: string | null;
  kind: string | null;
  void: boolean;
}

/** A workshop group or a kind of work: a code and a name. */
export interface WorkLabel {
  id: string;
  code: string;
  name: string;
}

export interface WorkLabels {
  groups: WorkLabel[];
  kinds: WorkLabel[];
}

export interface Workshop {
  /** Grams of the reference karat; positive = our metal is with them. */
  craftsmen: { party_id: string; party: string | null; metal: DecStr }[];
  documents: WorkshopDoc[];
}

export interface GoldDashboard {
  stock_by_karat: { karat: Karat; weight: DecStr; pieces: number }[];
  sold_today_weight: DecStr;
  sold_today_amount: Money;
  unfixed_net_21: DecStr;
  /** Loose gold: ledger gold stock that is not on a tag (21k grams). */
  bulk_21: DecStr;
  rate_history: { date: IsoDate; sell_21: Money; buy_21: Money; ounce: Money }[];
}

export interface GoldBoxStatus {
  to: IsoDate;
  money: { account_id: string; name: string; kind: "cash" | "bank"; balance: Money }[];
  stock_21: DecStr;
  bulk_21: DecStr;
  tags_by_karat: { karat: Karat; weight: DecStr; pieces: number }[];
  owed_to_us_21: DecStr;
  we_owe_21: DecStr;
  /** Weight result of the period: metal profit plus money profit bought as 21k at `rate_21`. */
  money_profit: Money;
  /** Income less purchases and expenses, without the value of the metal: the money side of `result_21`. */
  money_net: Money;
  gold_profit_21: DecStr;
  rate_21: Money | null;
  result_21: DecStr | null;
}

export interface MadeGoodsOptions {
  add_gold_pct_to_weight: boolean;
  charge_by_count: boolean;
  round_amount: boolean;
  has_stones: boolean;
  stone_not_in_total: boolean;
  multiply_weight_by_count: boolean;
  has_code: boolean;
  show_stock_under_name: boolean;
  show_last_documents: boolean;
  force_count: boolean;
  default_tax_pct: DecStr;
  default_profit_pct: DecStr;
  auto_discount_pct: DecStr;
}
export interface GoldSettings {
  karats: Karat[];
  default_wage_mode: "per_gram" | "fixed" | "percent";
  /** The karat the books count gold in (default 21); reports label it. */
  ref_karat: number;
  default_deduction_pct: DecStr;
  rate_source: "manual" | "market";
  show_customer_display: boolean;
  scale_only_weight: boolean;
  made_goods: MadeGoodsOptions;
}

type Empty = Record<string, never>;

/** A named making-charge rule that fills the wage of a new piece. */
export interface MakingCharge {
  id: string;
  code: string;
  name: string;
  basis: "per_gram" | "fixed" | "percent";
  /** For per_gram and fixed. */
  amount_minor: IntStr;
  /** For percent: of the piece's gold value at today's sell rate. */
  percent: DecStr;
  /** Increase (or, negative, decrease) applied to the result. */
  adjust_percent: DecStr;
  note: string;
  /** Item-type fields (تعریف لیست انواع کارساخته). */
  work_kind?: string;
  /** Tax-portal code (کد کار سامانه مودیان). */
  tax_code?: string;
  maker?: string;
  fixed_weight?: DecStr;
  sale_wage_minor?: IntStr;
  hidden?: boolean;
}

export interface GoldCapabilityTable {
  "gold.making.list": CapabilitySpec<Record<string, never>, MakingCharge[]>;
  "gold.making.save": CapabilitySpec<Omit<MakingCharge, "id"> & { id?: string }, MakingCharge>;
  "gold.making.delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "gold.rate.today": CapabilitySpec<Empty, GoldRateToday>;
  "gold.rate.set": CapabilitySpec<
    {
      karats: { karat: Karat; buy_minor: IntStr; sell_minor: IntStr }[];
      metals?: { metal: "silver" | "platinum"; buy_minor: IntStr; sell_minor: IntStr }[];
      ounce_minor?: IntStr;
      date?: string;
    },
    { ok: boolean }
  >;
  "gold.dashboard": CapabilitySpec<Empty, GoldDashboard>;
  "gold.box.status": CapabilitySpec<{ from?: IsoDate }, GoldBoxStatus>;
  "gold.tag.list": CapabilitySpec<Empty, GoldTag[]>;
  "gold.tag.intake": CapabilitySpec<
    {
      party_id: string | null;
      rows: GoldTagInput[];
      note: string;
      supplier_wage_minor?: IntStr;
      /** Labels without an identity card: no stock, nothing posted. */
      label_only?: boolean;
    },
    { id: string; number: string; tags: string[] }
  >;
  "gold.tag.update": CapabilitySpec<GoldTagInput & { id: string }, { ok: boolean }>;
  "gold.tag.delete": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "gold.tag.repair_start": CapabilitySpec<{ id: string; note?: string }, { ok: boolean }>;
  "gold.tag.repair_finish": CapabilitySpec<{ id: string; weight?: DecStr; note?: string }, { ok: boolean }>;
  "gold.tag.move": CapabilitySpec<
    { tag_ids: string[]; to: string; person: string; note: string },
    { id: string; number: string }
  >;
  "gold.tag.count": CapabilitySpec<{ codes: string[]; showcase: string }, TagCountResult>;
  "gold.tag.docs": CapabilitySpec<{ kind: "move" | "count" }, TagDoc[]>;
  "gold.tag.batches": CapabilitySpec<Empty, GoldTagBatch[]>;
  "gold.tag.bulk_update": CapabilitySpec<
    {
      field: "wage_minor" | "stone_minor" | "cost_minor" | "colour" | "size" | "maker" | "category" | "name";
      op?: "set" | "add" | "sub" | "add_pct" | "sub_pct" | "div";
      value: string;
      codes?: string[];
      dry_run?: boolean;
    },
    { ok: boolean; changed: number; skipped: number; dry_run: boolean }
  >;
  "gold.tag.set_rfid": CapabilitySpec<{ id: string; rfid: string }, { ok: boolean }>;
  "gold.conversion.post": CapabilitySpec<ConversionInput, { id: string; number: string }>;
  "gold.conversion.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.conversion.list": CapabilitySpec<Empty, ConversionList>;
  "gold.einvoice.list": CapabilitySpec<Empty, { rows: GoldEInvoice[]; waiting: GoldEInvoiceWaiting[] }>;
  "gold.einvoice.queue": CapabilitySpec<{ id: string }, { row: GoldEInvoice }>;
  "gold.einvoice.payload": CapabilitySpec<{ id: string }, { file_name: string; data: unknown }>;
  "gold.einvoice.quarterly": CapabilitySpec<
    { from: IsoDate; to: IsoDate },
    { from: IsoDate; to: IsoDate; rows: GoldQuarterRow[] }
  >;
  "gold.einvoice.set_status": CapabilitySpec<
    { id: string; status: Exclude<GoldEInvoiceStatus, "queued">; reference?: string; message?: string },
    { ok: boolean }
  >;
  "gold.commitment.save": CapabilitySpec<CommitmentInput, { id: string }>;
  "gold.commitment.settle": CapabilitySpec<
    { id: string; date?: IsoDate; ref?: string; undo?: boolean },
    { ok: boolean }
  >;
  "gold.commitment.list": CapabilitySpec<{ as_of?: IsoDate }, CommitmentItem[]>;
  "gold.commitment.report": CapabilitySpec<{ as_of?: IsoDate }, CommitmentReport>;
  "gold.custody.save": CapabilitySpec<CustodyInput, { id: string }>;
  "gold.custody.settle": CapabilitySpec<{ id: string; date?: string; undo?: boolean }, { ok: boolean }>;
  "gold.custody.list": CapabilitySpec<Empty, CustodyItem[]>;
  "gold.custody.photo": CapabilitySpec<{ id: string }, { data_url: string | null }>;
  "gold.custody.set_photo": CapabilitySpec<
    { id: string; photo: { content_type: string; data_base64: string } | null },
    { ok: boolean; has_photo: boolean }
  >;
  "gold.tag.photo": CapabilitySpec<{ id: string }, { data_url: string | null }>;
  "gold.tag.set_photo": CapabilitySpec<
    { id: string; photo: { name: string; content_type: string; data_base64: string } | null },
    { ok: boolean; has_photo: boolean }
  >;
  "gold.counter.complete": CapabilitySpec<CounterSale, { id: string; number: string }>;
  "gold.fixing.book": CapabilitySpec<Empty, FixingBook>;
  "gold.fixing.create": CapabilitySpec<
    {
      party_id: string;
      /** Weight at the entered purity (the legacy name `grams_21` still works). */
      weight?: DecStr;
      grams_21?: DecStr;
      rate_minor?: IntStr;
      /** Server-authoritative total: posted exactly, the rate is derived from it. */
      amount_minor?: IntStr;
      karat?: Karat;
      /** Per mille (`999.9`); wins over `karat`. */
      fineness?: DecStr;
      /** Close the whole balance whatever the typed weight rounds to. */
      close_all?: boolean;
      date?: IsoDate;
      /** Price currency code (defaults to the base unit) and its rate to base. */
      unit?: string;
      unit_id?: string;
      fx_rate?: string;
      rate_source?: "manual" | "table" | "market";
      accept_stale?: boolean;
    },
    { ok: boolean; id?: string /** document number */; number?: string }
  >;
  /** Reverses a posted fixing (a reversing document dated today) and reopens its metal. */
  "gold.fixing.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.wholesale.list": CapabilitySpec<Empty, Wholesaler[]>;
  "gold.wholesale.tx": CapabilitySpec<WholesaleTx, { ok: boolean }>;
  "gold.party.balance": CapabilitySpec<{ party_id: string }, { karat: Karat; weight: DecStr }[]>;
  /** Every party with an open metal balance (21k grams), for the contacts list. */
  /** Metal statement of one party: opening and every document, with a running 21k balance. */
  "gold.party.statement": CapabilitySpec<
    { party_id: string },
    {
      lines: { date: IsoDate; number: string; kind: string; doc_id: string; weight: DecStr; balance: DecStr }[];
      balance: DecStr;
    }
  >;
  "gold.party.balances": CapabilitySpec<Record<string, never>, { party_id: string; karat: Karat; weight: DecStr }[]>;
  "gold.opening.post": CapabilitySpec<{ date: IsoDate; lines: OpeningLine[] }, { id: string; number: string }>;
  "gold.party.limit": CapabilitySpec<{ party_id: string }, { karat: Karat; weight: DecStr | null }>;
  "gold.party.limit_set": CapabilitySpec<
    { party_id: string; weight: DecStr | null },
    { karat: Karat; weight: DecStr | null }
  >;
  "gold.voucher.save": CapabilitySpec<
    {
      party_id: string;
      lines: VoucherLine[];
      date?: string;
      note?: string;
      over_limit_ok?: boolean;
      tax_exempt?: boolean;
      header?: VoucherHeader;
    },
    /** `voucher` is the saved document in the `gold.voucher.list` row shape, so a screen shows it without a refetch. */
    { id: string; number: string; voucher?: Voucher }
  >;
  "gold.voucher.save_draft": CapabilitySpec<
    { party_id: string; lines: VoucherLine[]; date?: string; note?: string; header?: VoucherHeader },
    { id: string }
  >;
  "gold.voucher.drafts": CapabilitySpec<Empty, VoucherDraft[]>;
  "gold.voucher.post_draft": CapabilitySpec<{ id: string }, { id: string; number: string; voucher?: Voucher }>;
  "gold.voucher.discard_draft": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "gold.closing.preview": CapabilitySpec<ClosingOptions, ClosingPreview>;
  "gold.closing.apply": CapabilitySpec<ClosingOptions, ClosingRecord>;
  "gold.closing.list": CapabilitySpec<Empty, ClosingRecord[]>;
  "gold.voucher.describe": CapabilitySpec<{ id: string; note: string }, { ok: boolean }>;
  "gold.voucher.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.voucher.list": CapabilitySpec<{ number?: string }, Voucher[]>;
  "gold.party.account": CapabilitySpec<
    { party_id: string },
    { metal: DecStr; silver: DecStr; platinum: DecStr; money: Money }
  >;
  /** Fine grams of silver and platinum the shop holds. */
  "gold.metal.stock": CapabilitySpec<Empty, { silver: DecStr; platinum: DecStr }>;
  "gold.assay.receive": CapabilitySpec<
    {
      party_id?: string;
      weight: DecStr;
      claimed: DecStr;
      lab_id?: string;
      lab_party_id?: string;
      lab_ref?: string;
      date?: IsoDate;
      note?: string;
    },
    { id: string; number: string }
  >;
  "gold.assay.result": CapabilitySpec<
    {
      id: string;
      purity: DecStr;
      weight_after?: DecStr;
      lab_ref?: string;
      apply_similar?: boolean;
      /** The lab fee, in base-currency minor units, paid from `fee_account_id`. */
      fee_minor?: IntStr;
      fee_account_id?: string;
    },
    { ok: boolean; applied?: number }
  >;
  "gold.assay.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.assay.list": CapabilitySpec<Empty, Assay[]>;
  "gold.lab.save": CapabilitySpec<{ id?: string; name: string; phone?: string; address?: string }, { id: string }>;
  "gold.lab.list": CapabilitySpec<Empty, AssayLab[]>;
  "gold.coin.save": CapabilitySpec<
    {
      id?: string;
      name: string;
      weight: DecStr;
      purity: DecStr;
      buy_minor: IntStr;
      sell_minor: IntStr;
      hidden?: boolean;
      metal?: CoinMetal;
      kind?: CoinKind;
      coin_type?: CoinType;
      hide_in_split?: boolean;
    },
    { id: string }
  >;
  "gold.coin.list": CapabilitySpec<Empty, Coin[]>;
  "gold.item.save": CapabilitySpec<GoldItemInput, { id: string; code: string }>;
  "gold.item.set_active": CapabilitySpec<{ id: string; active: boolean }, { ok: boolean }>;
  "gold.item.list": CapabilitySpec<Empty, GoldItemList>;
  "gold.item.photo": CapabilitySpec<{ id: string }, { data_url: string | null }>;
  "gold.item.set_photo": CapabilitySpec<
    { id: string; photo: { name: string; content_type: string; data_base64: string } | null },
    { ok: boolean; has_photo: boolean }
  >;
  "gold.item.link_tags": CapabilitySpec<{ item_code: string; tag_ids: string[] }, { changed: number }>;
  "gold.item.migrate": CapabilitySpec<Empty, { items: number; tags: number; coins: number }>;
  "gold.coin.move": CapabilitySpec<
    {
      side: CoinSide;
      coin_id: string;
      qty: number;
      party_id?: string;
      price_minor?: IntStr;
      account_id?: string;
      /** Split payment over several boxes; the sum may not exceed the total. */
      payments?: {
        account_id: string;
        amount_minor: IntStr;
        /** `cheque` files a received (sale) or issued (buy) cheque in the register. */
        method?: "cheque";
        cheque_number?: string;
        cheque_due_date?: string;
      }[];
      date?: string;
      note?: string;
      over_limit_ok?: boolean;
    },
    { id: string; number: string }
  >;
  "gold.coin.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.coin.history": CapabilitySpec<Empty, CoinDoc[]>;
  "gold.tag.breakdown": CapabilitySpec<{ id: string }, { ok: boolean }>;
  "gold.stone.save": CapabilitySpec<
    {
      id?: string;
      name: string;
      name_en?: string;
      cut?: string;
      currency?: string;
      buy_minor: IntStr;
      sell_minor: IntStr;
      hidden?: boolean;
    },
    { id: string }
  >;
  "gold.stone.list": CapabilitySpec<Empty, Stone[]>;
  "gold.stone.move": CapabilitySpec<
    {
      side: Exclude<StoneSide, "unset">;
      stone_id: string;
      tag_id?: string;
      carats: DecStr;
      party_id?: string;
      price_minor?: IntStr;
      account_id?: string;
      note?: string;
      count?: number;
      size?: string;
      color?: string;
      cut?: string;
      weight_effect?: StoneWeightEffect;
      setting_fee_minor?: IntStr;
      over_limit_ok?: boolean;
    },
    { id: string; number: string }
  >;
  "gold.stone.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.stone.history": CapabilitySpec<Empty, StoneDoc[]>;
  "gold.plating.save": CapabilitySpec<
    {
      id?: string;
      name: string;
      basis: "piece" | "gram";
      price_minor: IntStr;
      cost_minor: IntStr;
      hidden?: boolean;
    },
    { id: string }
  >;
  "gold.plating.list": CapabilitySpec<Empty, Plating[]>;
  "gold.alloy.save": CapabilitySpec<
    { date?: IsoDate; doc_number?: string; lines: AlloyLine[]; base: DecStr; ingot: DecStr; silver_share: DecStr },
    { id: string; number: string }
  >;
  "gold.alloy.list": CapabilitySpec<Empty, AlloyDoc[]>;
  "gold.plater_fee.save": CapabilitySpec<
    { id?: string; plater_party_id: string; color: PlatingColor; fee_minor: IntStr; hidden?: boolean },
    { id: string }
  >;
  "gold.plater_fee.list": CapabilitySpec<Empty, PlaterFee[]>;
  "gold.price.save": CapabilitySpec<
    {
      id?: string;
      group: "stone" | "pearl";
      name: string;
      size?: string;
      unit: "carat" | "piece";
      buy_minor?: IntStr;
      sell_minor?: IntStr;
      hidden?: boolean;
    },
    { id: string }
  >;
  "gold.price.list": CapabilitySpec<Empty, PriceItem[]>;
  "gold.worksheet.save": CapabilitySpec<WorksheetInput, { id: string }>;
  "gold.worksheet.list": CapabilitySpec<Empty, Worksheet[]>;
  "gold.worksheet.apply": CapabilitySpec<{ id: string; tag_ids: string[] }, { count: number }>;
  "gold.plating.move": CapabilitySpec<
    {
      side: "sell" | "buy";
      plating_id: string;
      qty: DecStr;
      party_id: string;
      price_minor?: IntStr;
      account_id?: string;
      note?: string;
      over_limit_ok?: boolean;
    },
    { id: string; number: string }
  >;
  "gold.plating.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.plating.history": CapabilitySpec<Empty, PlatingDoc[]>;
  "gold.workshop.move": CapabilitySpec<
    {
      side: WorkshopSide;
      party_id: string;
      weight: DecStr;
      purity: DecStr;
      wage_minor?: IntStr;
      account_id?: string;
      group_id?: string;
      kind_id?: string;
      date?: IsoDate;
      note?: string;
    },
    { id: string; number: string }
  >;
  "gold.workshop.labels": CapabilitySpec<Empty, WorkLabels>;
  "gold.workshop.label_save": CapabilitySpec<
    { type: "group" | "kind"; id?: string; code: string; name: string },
    WorkLabel
  >;
  "gold.workshop.label_delete": CapabilitySpec<{ type: "group" | "kind"; id: string }, { ok: boolean }>;
  "gold.workshop.void": CapabilitySpec<{ id: string; reason?: string }, { ok: boolean }>;
  "gold.workshop.list": CapabilitySpec<Empty, Workshop>;
  "gold.settings.get": CapabilitySpec<Empty, GoldSettings>;
  "gold.settings.save": CapabilitySpec<GoldSettings, { ok: boolean }>;
}

export interface GoldCapabilities extends CapabilityMap, GoldCapabilityTable {}
