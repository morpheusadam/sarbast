/**
 * The Tahesab voucher entry form (TADDINSANAD) as data: 17 tabs, each with its radio sub-types and the
 * inputs of that sub-type in Tahesab's order. The screen renders from this table.
 *
 * Field ids are either CORE ids (inputs the voucher line already has: weight, karat, wage, rate ...) or
 * EXTRA ids (Tahesab inputs that the server only keeps as text next to the line, see `EXTRAS`).
 * `fields` are the visible inputs, `more` are the ones Tahesab hides until needed (collapsed here).
 *
 * `k` maps a sub-type to the accounting kind of the line: `[kind when we receive, kind when we give]`.
 * A sub-type with `k: null` has no accounting effect in Sarbast yet: it is kept as a described note line
 * (kind `note`) with its extra inputs, and the screen says so.
 */
import type { VoucherKind } from "@sarbast/client-gold";

export type ExtraType = "text" | "dec" | "int" | "date" | "check";

/** Inputs the voucher line has natively. */
export const CORE_FIELDS = [
  "metal",
  "weight",
  "karat",
  "fineness",
  "tare",
  "assay_ref",
  "item",
  "discount_weight",
  "wage",
  "wage_mode",
  "rate",
  "rate_unit",
  "rate_fx",
  "amount",
  "account",
  "third",
  "third_unit",
  "third_base",
  "fx_box",
  "pay_box",
  "note",
] as const;
export type CoreField = (typeof CORE_FIELDS)[number];
export const isCoreField = (id: string): id is CoreField => (CORE_FIELDS as readonly string[]).includes(id);

/** Tahesab inputs kept as text next to the line (`line.extra`). */
export const EXTRAS: Record<string, ExtraType> = {
  // gold / made goods
  lab_name: "text",
  packet_no: "text",
  convert_to: "text",
  purpose: "text",
  tracking: "text",
  settle: "check",
  settle_date: "date",
  save_details: "check",
  total: "dec",
  count: "int",
  metal_price: "dec",
  metal_price_g: "dec",
  percent: "dec",
  gold_percent: "dec",
  stone_weight: "dec",
  stone_price: "dec",
  base_code: "text",
  discount: "dec",
  vat: "dec",
  profit: "dec",
  tag_id: "text",
  calc_method: "text",
  parity: "dec",
  scale_weight: "dec",
  no_karat_effect: "check",
  // record-only twins of the core inputs
  x_weight: "dec",
  x_karat: "dec",
  x_amount: "dec",
  claim_money: "dec",
  // cheques and bank
  cheque_search_back: "text",
  cheque_search_no: "text",
  cheque_no: "text",
  cheque_amount: "dec",
  cheque_bank: "text",
  cheque_date: "date",
  cheque_back: "text",
  cheque_acct: "text",
  cost: "check",
  fee: "check",
  print_cheque: "check",
  pos: "check",
  bank_account: "text",
  balance: "dec",
  to_account: "text",
  // coin, stone, base, currency, goods, misc rows
  coin_name: "text",
  unit_price: "dec",
  stone_name: "text",
  weight_unit: "text",
  stone_weight_g: "dec",
  profit_pct: "dec",
  base_type: "text",
  work_count: "int",
  plating_fee: "dec",
  deduct: "dec",
  advance: "dec",
  plating_wage: "dec",
  count_wage: "check",
  mount_type: "text",
  mount_fee: "dec",
  currency_type: "text",
  fx_amount: "dec",
  goods_name: "text",
  measure_unit: "text",
  description: "text",
  account_no: "text",
  bank_name: "text",
};

export interface SubType {
  id: string;
  /** `[kind when we receive, kind when we give]`; null = described note line only. */
  k: readonly [VoucherKind, VoucherKind] | null;
  /** Visible inputs in Tahesab's order. */
  fields: readonly string[];
  /** Inputs Tahesab shows only on demand. */
  more: readonly string[];
  /** A money amount typed beside the weight that becomes its own money line (Tahesab "طلب مالي"). */
  companion?: { field: string; kinds: readonly [VoucherKind, VoucherKind] };
  /** Default description pair `[receive, give]` from the document-description defaults. */
  desc?: readonly [string, string];
  /** A currency purchase: posts a money line in the foreign box and the opposite one in the base box (F15). */
  fx?: boolean;
}
export interface VoucherTab {
  id: string;
  subs: readonly SubType[];
}

const f = (s: string): readonly string[] => (s ? s.split(" ") : []);
const sub = (
  id: string,
  k: readonly [VoucherKind, VoucherKind] | null,
  fields: string,
  more = "",
  extra: Pick<SubType, "companion" | "desc" | "fx"> = {},
): SubType => ({ id, k, fields: f(fields), more: f(more), ...extra });

const IO = ["gold_in", "gold_out"] as const;
const BS = ["buy", "sell"] as const;
const TW = ["to_weight", "to_weight"] as const;

const RAW = "weight karat packet_no lab_name convert_to note settle";
const MADE = "weight item wage karat convert_to total count metal_price note percent save_details settle";
const MADE_MORE = "stone_weight stone_price metal_price_g base_code discount vat profit gold_percent";
const TAG = "tag_id weight karat wage note";
const TAG_MORE = "metal_price_g percent count total convert_to profit vat discount gold_percent";
const BASE = "base_type work_count x_weight base_code plating_fee note";
const BASE_MORE = "deduct advance plating_wage count_wage";
const STONE_M = "stone_name x_weight stone_weight_g weight_unit count base_code mount_type mount_fee count_wage note";
const BANK = "bank_account balance cheque_no x_amount cheque_date note";
const BANK_MORE = "to_account cost fee print_cheque pos";
/** A cheque handed in or out files a real cheque (D19): number, amount, issuing bank, due date, box. */
const CHEQUE_NEW = "cheque_no amount cheque_bank cheque_date account note";
/** A cheque handed back or reported bad is found by its number. */
const CHEQUE_BACK = "cheque_search_no note";
/** A currency purchase: the foreign box, the amount in that currency, the price or the base total, the base box. */
const FX = "fx_box fx_amount unit_price total pay_box parity note";
const MONETIZE_W = "weight karat rate_unit rate profit";
const MONETIZE_REC = "x_weight x_karat metal_price profit";

export const TABS: readonly VoucherTab[] = [
  {
    id: "raw",
    subs: [
      sub("melted", IO, RAW, "", { desc: ["enter_melted", "exit_melted"] }),
      sub("melted_cond", IO, RAW),
      sub("misc", IO, RAW, "", { desc: ["enter_misc", "exit_misc"] }),
      sub("sawala", IO, RAW, "", { desc: ["get_sawala", "pay_sawala"] }),
    ],
  },
  {
    id: "made",
    subs: [
      sub("made_in", IO, MADE, MADE_MORE, { desc: ["enter_made", "exit_made"] }),
      sub("made_buy", BS, MADE, MADE_MORE, { desc: ["buy_made", "sell_made"] }),
      sub("made_return_in", IO, MADE, MADE_MORE, { desc: ["enter_made_return", "exit_made_return"] }),
      sub("made_return_buy", BS, MADE, MADE_MORE),
      sub("made_in_tag", IO, MADE, MADE_MORE),
    ],
  },
  {
    id: "tag",
    subs: [
      sub("tag_in", IO, TAG, TAG_MORE, { desc: ["enter_tag", "exit_tag"] }),
      sub("tag_return_buy", BS, TAG, TAG_MORE),
      sub("tag_return_in", IO, TAG, TAG_MORE, { desc: ["enter_tag_return", "exit_tag_return"] }),
    ],
  },
  {
    id: "cash",
    subs: [
      sub("cash_in", ["money_in", "money_out"], "amount account note tracking settle", "", {
        desc: ["cash_in", "cash_out"],
      }),
      sub("cash_discount", null, "x_amount note tracking settle", "", { desc: ["discount", "discount"] }),
      sub("cash_installment", null, "x_amount note tracking"),
    ],
  },
  {
    id: "cheque",
    subs: [
      sub("cheque_in", ["cheque_in", "cheque_out"], CHEQUE_NEW),
      sub("cheque_return", ["cheque_return", "cheque_return"], CHEQUE_BACK),
    ],
  },
  {
    id: "sale",
    subs: [
      sub(
        "buy_plain",
        BS,
        "weight karat rate_unit convert_to rate total note settle settle_date",
        "scale_weight no_karat_effect",
      ),
      sub(
        "buy_misc",
        BS,
        "weight karat rate_unit convert_to rate total note packet_no lab_name calc_method profit parity settle settle_date",
        "scale_weight no_karat_effect",
        { desc: ["buy_misc", "sell_misc"] },
      ),
      sub(
        "buy_melted",
        BS,
        "weight karat rate_unit convert_to rate total note packet_no lab_name calc_method profit parity settle settle_date",
        "scale_weight no_karat_effect",
        { desc: ["buy_melted", "sell_melted"] },
      ),
    ],
  },
  {
    id: "monetize",
    subs: [
      sub("mon_doc_w2m", null, MONETIZE_REC),
      sub("mon_acc_m2w", TW, MONETIZE_W),
      sub("mon_acc_w2m", null, MONETIZE_REC),
      sub("mon_doc_m2w", TW, MONETIZE_W),
      sub("mon_both_w2m", null, MONETIZE_REC),
      sub("mon_both_m2w", TW, MONETIZE_W),
    ],
  },
  {
    id: "bank",
    subs: [
      sub("bank_cheque_pay", null, BANK, BANK_MORE),
      sub("bank_receive", null, BANK, BANK_MORE),
      sub("bank_deposit", null, BANK, BANK_MORE),
      sub("bank_withdraw", null, BANK, BANK_MORE),
      sub("bank_pay", null, BANK, BANK_MORE),
      sub("bank_transfer", null, BANK, BANK_MORE),
    ],
  },
  {
    id: "claim",
    subs: [
      sub("claim_our", ["claim", "debt"], "weight claim_money convert_to karat note purpose tracking settle", "", {
        companion: { field: "claim_money", kinds: ["claim_money", "debt_money"] },
        desc: ["claim", "debt"],
      }),
      sub("claim_prior", null, "x_weight x_amount convert_to x_karat note purpose tracking settle"),
    ],
  },
  {
    id: "coin",
    subs: [
      sub("coin_in", IO, "coin_name count weight karat convert_to total note settle", "unit_price", {
        desc: ["enter_coin", "exit_coin"],
      }),
      sub("coin_buy", BS, "coin_name count weight karat convert_to total note settle", "unit_price", {
        desc: ["buy_coin", "sell_coin"],
      }),
      sub("coin_buy_plain", BS, "coin_name count weight karat convert_to total note settle", "unit_price"),
      sub("coin_prior", null, "coin_name count x_weight x_karat convert_to total note settle", "unit_price"),
      sub("coin_claim", ["claim", "debt"], "coin_name count weight karat convert_to total note settle", "unit_price"),
    ],
  },
  {
    id: "expense",
    subs: [sub("expense", null, "x_amount purpose note settle", "", { desc: ["expense", "income"] })],
  },
  {
    id: "stone",
    subs: [
      sub("stone_in", null, "stone_name x_weight weight_unit count unit_price note", "total profit_pct"),
      sub("stone_buy", null, "stone_name x_weight weight_unit count unit_price note", "total profit_pct"),
    ],
  },
  {
    id: "base",
    subs: [
      sub("base_out_setter", null, BASE, BASE_MORE),
      sub("base_out_done", null, BASE, BASE_MORE),
      sub("base_advance", null, BASE, BASE_MORE),
      sub("base_out_plating", null, BASE, BASE_MORE),
      sub("base_in_tag", null, BASE, BASE_MORE),
      sub("base_out_polish", null, BASE, BASE_MORE),
      sub("base_out_again", null, BASE, BASE_MORE),
      sub("base_out_merge", null, BASE, BASE_MORE),
    ],
  },
  {
    id: "stone_m",
    subs: [
      sub("sm_out_setter", null, STONE_M),
      sub("sm_out_done", null, STONE_M),
      sub("sm_in_return", null, STONE_M),
      sub("sm_advance", null, STONE_M),
      sub("sm_in_broken", null, STONE_M),
      sub("sm_powdered", null, STONE_M),
    ],
  },
  {
    id: "currency",
    subs: [
      sub("fx_buy", null, FX, "", { fx: true }),
      sub("fx_buy_plain", null, FX, "", { fx: true }),
    ],
  },
  {
    id: "goods",
    subs: [
      sub("goods_buy", null, "goods_name count x_weight measure_unit unit_price total note"),
      sub("goods_in", null, "goods_name count x_weight measure_unit unit_price total note"),
      sub("goods_buy_plain", null, "goods_name count x_weight measure_unit unit_price total note"),
    ],
  },
  {
    id: "sh",
    subs: [
      sub("sh_row", null, "description"),
      sub("sh_account_get", null, "description account_no bank_name"),
      sub("sh_deposit_get", null, "description account_no bank_name x_amount tracking"),
      sub("sh_deposit_cancel", null, "description account_no bank_name x_amount tracking"),
    ],
  },
];

/** The document-description defaults of Tahesab's TCHANGE_SANAD_DEFAULTS form, in its order. */
export const DESC_IDS = [
  "enter_misc",
  "exit_made",
  "enter_made",
  "exit_misc",
  "enter_made_return",
  "exit_made_return",
  "buy_misc",
  "sell_misc",
  "buy_melted",
  "sell_melted",
  "buy_coin",
  "sell_coin",
  "buy_bar",
  "sell_bar",
  "income",
  "expense",
  "claim",
  "debt",
  "discount",
  "get_sawala",
  "gold_pct",
  "gold_pct_return",
  "cash_out",
  "cash_in",
  "pay_sawala",
  "buy_made",
  "sell_made",
  "exit_tag",
  "enter_tag",
  "enter_tag_return",
  "exit_tag_return",
  "tag_jewel",
  "tag_gold",
  "tag_gold_s",
  "enter_melted",
  "exit_melted",
  "exit_coin",
  "enter_coin",
] as const;
export type DescId = (typeof DESC_IDS)[number];

export const SUB_IDS: readonly string[] = TABS.flatMap((t) => t.subs.map((s) => s.id));

export function findSub(id: string): { tab: VoucherTab; sub: SubType } | null {
  for (const tab of TABS) {
    const sub = tab.subs.find((s) => s.id === id);
    if (sub) return { tab, sub };
  }
  return null;
}

/** Kind of the line a sub-type makes for the document direction (receive = in, give = out). */
export function kindFor(s: SubType, direction: "in" | "out"): VoucherKind {
  return s.k ? s.k[direction === "in" ? 0 : 1] : "note";
}

/** The sub-type to show when the accounting kind was chosen directly: the current tab first, then any. */
export function subForKind(kind: VoucherKind, tabId?: string): { tab: VoucherTab; sub: SubType } | null {
  const order = [...TABS].sort((a, b) => Number(b.id === tabId) - Number(a.id === tabId));
  for (const tab of order) {
    const sub = tab.subs.find((s) => s.k?.includes(kind));
    if (sub) return { tab, sub };
  }
  return null;
}

/** Description default id of a sub-type for the direction, if Tahesab has one. */
export function descFor(s: SubType, direction: "in" | "out"): DescId | null {
  const d = s.desc?.[direction === "in" ? 0 : 1];
  return (DESC_IDS as readonly string[]).includes(d ?? "") ? (d as DescId) : null;
}

/** The text of a described note line: its sub-type and the extras that were filled in. */
export function composeNote(
  label: string,
  extra: Record<string, string> | undefined,
  label_of: (id: string) => string,
  show: (id: string, value: string) => string = (_id, v) => v,
): string {
  const parts = Object.entries(extra ?? {})
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${label_of(k)}: ${v === "1" ? "+" : show(k, v)}`);
  return [label, ...parts].join(" | ").slice(0, 500);
}

/**
 * How a typed extra reads in a note (F29): a date in the user's calendar (Jalali for fa/ckb), a number grouped
 * like everywhere else; the raw digits and the Gregorian date are what the form stored, not what people read.
 */
export function extraShown(fmt: {
  date: (iso: string) => string;
  number: (v: string) => string;
}): (id: string, value: string) => string {
  return (id, value) => {
    const type = EXTRAS[id];
    if (type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return fmt.date(value);
    if ((type === "dec" || type === "int") && /^-?\d+(\.\d+)?$/.test(value)) return fmt.number(value);
    return value;
  };
}

/** Every id of a sub-type (visible and hidden). */
export const allFields = (s: SubType): readonly string[] => [...s.fields, ...s.more];

/** Pull the extras of a line out of the text inputs: empty values are dropped. */
export function cleanExtra(values: Record<string, string>, ids: readonly string[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const v = (values[id] ?? "").trim();
    if (v && id in EXTRAS) out[id] = v.slice(0, 200);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
