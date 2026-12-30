import { demoReceiptsOnly, demoRoles } from "./access-mock";
import type { AccessIds } from "./access-mock";
import type { MoneyMockIds } from "./money-mock";
import {
  type Company,
  type CoreCapabilityTable,
  decAdd,
  type DecStr,
  decStr,
  type DocumentRow,
  errorEnvelope,
  type Item,
  type Invoice,
  type InstalmentDue,
  type InstalmentPlan,
  type InvoiceLine,
  intStr,
  type IsoDate,
  type ImportReport,
  type ImportShop,
  isoDate,
  type LedgerLine,
  type Money,
  type Party,
  type PartyCall,
  type PartyProfile,
  type ReportCell,
  type ReportResult,
  vatOf,
} from "@sarbast/client-core";
import type { smsHandlers } from "./sms-mock";
import { aiHandlers } from "./ai-mock";
import { artHandlers } from "./art-mock";
import { excelImportHandlers } from "./excel-import-mock";
import { yearHandlers } from "./years-mock";
import { shopStockHandlers, stockMovement } from "./shop-stock-mock";
import { portalHandlers, SLIP } from "./portal-mock";
import { itemExtras, openItem, stockHandlers } from "./stock-mock";
import { inUnits } from "./shop-mock";
import { shopAnswer } from "./smart-mock";
import { saleProfit } from "./shop-profit-mock";
import { accountRow, addToMoneyAccount, expenseLog, expensesOf, giveBack } from "./shop-books-mock";
import { type Store, editionOf, nextNumber, today } from "./store";
import { addDays, big, foldName, iqd, iso, monthStart } from "./util";

/** Fake market table, per 1 USD, mirroring the server's local provider (no network, no keys). */
const FAKE_PER_USD: Record<string, string> = {
  USD: "1",
  AED: "3.6725",
  TRY: "34.5",
  IQD: "1310",
  IRT: "62000",
  IRR: "620000",
  EUR: "0.92",
  GBP: "0.79",
};

const ARCHIVED = new WeakMap<object, Set<string>>();
/** Companies this mock login has archived (hidden from the list, nothing removed). */
function archivedOf(store: object): Set<string> {
  let s = ARCHIVED.get(store);
  if (!s) ARCHIVED.set(store, (s = new Set()));
  return s;
}

function baseCode(): string {
  return iqd(0n).unit;
}

function mockStamp(): string {
  return new Date().toISOString().slice(0, 19) + "Z";
}

/** Base units per 1 unit of `code`, 6 decimals, or null when either side is not in the table. */
function mockFakeRate(base: string, code: string): string | null {
  const b = FAKE_PER_USD[base];
  const c = FAKE_PER_USD[code];
  if (!b || !c) return null;
  const v = Number(b) / Number(c);
  return v.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

const MOCK_SCALE: Record<string, number> = { IQD: 0, IRT: 0, IRR: 0, TRY: 2, AED: 2, USD: 2, EUR: 2, GBP: 2 };

/** amount (minor of `unit`) times rate, in minor units of the base, half away from zero. */
export function mockConvert(minor: bigint, unit: string, rate: string, base: string): bigint {
  const [w = "0", f = ""] = rate.split(".");
  const num = BigInt(w + f) * minor * 10n ** BigInt(MOCK_SCALE[base] ?? 2);
  const den = 10n ** BigInt(f.length) * 10n ** BigInt(MOCK_SCALE[unit] ?? 2);
  const half = den / 2n;
  return num >= 0n ? (num + half) / den : -((-num + half) / den);
}

/** Minor units of `unit` worth `baseMinor` of the base at `rate` (base units per 1 unit), half away from zero. */
function mockToDoc(baseMinor: bigint, unit: string, rate: string, base: string): bigint {
  const [w = "0", f = ""] = rate.split(".");
  const num = baseMinor * 10n ** BigInt(MOCK_SCALE[unit] ?? 2) * 10n ** BigInt(f.length);
  const den = BigInt(w + f) * 10n ** BigInt(MOCK_SCALE[base] ?? 2);
  const half = den / 2n;
  return num >= 0n ? (num + half) / den : -((-num + half) / den);
}

/** Stand-in for the server's password protection: not secure, only keeps the same flow in the mock. */
function mockSeal(plain: string, password: string): string {
  return `sotun-seal/1\n${btoa(unescape(encodeURIComponent(password)))}\n${btoa(unescape(encodeURIComponent(plain)))}\n`;
}

function mockOpen(sealed: string, password: string): string {
  const [, key = "", body = ""] = sealed.split("\n");
  if (key !== btoa(unescape(encodeURIComponent(password)))) fail("backup.password", "password");
  return decodeURIComponent(escape(atob(body)));
}

/** Not SHA-256, just enough to notice an edited file in the mock. */
function mockSum(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16).padStart(8, "0");
}

const mockBackup = (company: Company): string => {
  const body = `{"format":"sotun-backup/1","tables":["setup_company"]}\n${JSON.stringify({ table: "setup_company", row: company })}\n`;
  const meta = {
    app: "sarbast",
    app_version: "mock",
    schema_version: 1,
    created_at: new Date().toISOString(),
    rows: 1,
    tables: 1,
    sha256: mockSum(body),
  };
  return `${body}${JSON.stringify({ table: "_backup_meta", row: meta })}\n`;
};

/** Open a copy and report on it without touching anything: the dry run. */
function mockInspect(file: string, password?: string) {
  const sealed = file.startsWith("sotun-seal/1\n");
  const content = sealed ? mockOpen(file, password ?? "") : file;
  const all = content.split("\n").filter((l) => l !== "");
  const last = all[all.length - 1] ?? "";
  const hasMeta = last.startsWith('{"table":"_backup_meta",');
  const body = `${(hasMeta ? all.slice(0, -1) : all).join("\n")}\n`;
  const meta = hasMeta
    ? (JSON.parse(last) as { row: { sha256: string; app_version: string; schema_version: number; created_at: string } })
        .row
    : null;
  if (meta && meta.sha256 !== mockSum(body)) fail("backup.corrupt", "content");
  const row = all.find((l) => l.startsWith('{"table":"setup_company",'));
  if (!row) fail("backup.invalid", "content");
  const company = (JSON.parse(row ?? "{}") as { row: Company }).row;
  return { sealed, meta, company, rows: all.length - 1 - (hasMeta ? 1 : 0) };
}

/** Whole days from `due` to `date` (today when empty), never negative. */
function lateDays(due: string, date?: string): number {
  const on = Date.parse(date ?? new Date().toISOString().slice(0, 10));
  return Math.max(0, Math.round((on - Date.parse(due)) / 86_400_000));
}

export const MOCK_BACKEND_MARKER = "sarbast-mock-backend-v0";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
/** Added by ledger-shop-mock.ts, like the invoice page by shop-mock.ts. */
type BookId = "core.ledger.page" | `core.journal.draft_${"list" | "save" | "post" | "delete"}`;

type SimpleId = `core.shop.${"next_number" | "bank_report" | "profit_simple"}`;
/** `core.sms.*` panel settings and the backup history live in `sms-mock.ts`, registered beside these. */
type SmsId = Exclude<
  keyof ReturnType<typeof smsHandlers>,
  "core.sms.set_status" | "core.portal.registration_approve" | "core.portal.registration_reject"
>;
/** The paged lists live in their own mock files. */
type PeopleId = `core.party.${"page" | "next_code" | "card" | "documents" | "debts" | "followups"}`;
export type CoreHandlers = {
  [K in Exclude<
    keyof CoreCapabilityTable,
    "core.invoice.page" | "core.dashboard.shop" | BookId | SimpleId | MoneyMockIds | SmsId | AccessIds | PeopleId
  >]: (input: In<K>) => Out<K>;
};

export class MockFailure extends Error {
  readonly envelope: ReturnType<typeof errorEnvelope>;
  constructor(envelope: ReturnType<typeof errorEnvelope>) {
    super(envelope.code);
    this.envelope = envelope;
  }
}

/** Copy of `o` without `keys`; keeps list payloads small. */
function omit<T extends object, K extends keyof T>(o: T, keys: readonly K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !(keys as readonly PropertyKey[]).includes(k))) as Omit<
    T,
    K
  >;
}

export function fail(code: string, path?: string): never {
  const envelope = errorEnvelope(code, "validation", { retryable: false });
  if (path) envelope.issues.push({ path, code, params: {} });
  throw new MockFailure(envelope);
}

/** The demo takes over an invented shop; no book of the demo changes. */
let importPolls = 0;
const demoImportShop: ImportShop = {
  id: "1",
  name: "فروشگاه نمونه",
  from: isoDate("2026-03-21"),
  to: isoDate("2026-12-20"),
  counts: {
    customers: 38,
    products: 64,
    warehouses: 2,
    sales: 57,
    purchases: 9,
    payments: 41,
    expenses: 12,
    accounts: 5,
    journals: 3,
  },
  sums: { owed_by_customers: "48250000", owed_on_purchases: "21700000", sales: "312400000", purchases: "188600000" },
  dollars: true,
  rate: "95000",
  notes: { drafts: 2, unknown_payer: 1, users_not_created: 2, logo_not_taken: 1 },
};
const demoImportReport: ImportReport = {
  shop: { name: demoImportShop.name },
  unit: "IRT",
  differences: 0,
  customers: {
    same: 38,
    rounded: 0,
    different: 0,
    rows: [
      {
        name: "پخش مهر",
        unit: "IRT",
        state: "same",
        zhmeryar_minor: "0",
        purchases_minor: "-21700000",
        sarbast_minor: "-21700000",
      },
    ],
  },
  stock: { same: 96, rounded: 0, different: 0, rows: [] },
  accounts: { same: 5, rounded: 0, different: 0, rows: [] },
  trial: { debit_minor: "918300000", credit_minor: "918300000", balanced: true },
  notes: {
    unknown_payer: { count: 1, samples: ["REC-000029"] },
    users_not_created: { count: 2, samples: ["کاربر نمونهٔ یک", "کاربر نمونهٔ دو"] },
    logo_not_taken: { count: 1, samples: [] },
  },
};

const listItems: Out<"core.list.list"> = [];
const notebook: Out<"core.notebook.list"> = [];
const occasions: Out<"core.occasion.list"> = [];
const reviewMarks: Out<"core.review.list"> = [];

function documents(store: Store): DocumentRow[] {
  const inv: DocumentRow[] = store.invoices.map((i) => ({
    id: i.id,
    number: i.number,
    type: i.kind.startsWith("sale") ? "sale" : "purchase",
    date: i.date,
    party_name: i.party_name,
    amount: i.total,
    status: i.status,
    created_by: "سامان",
    lines: 2,
  }));
  const pay: DocumentRow[] = store.payments.map((p) => ({
    id: p.id,
    number: p.number,
    type: p.kind,
    date: p.date,
    party_name: p.party_name,
    amount: p.amount,
    status: p.status,
    created_by: "هیوا",
    lines: 2,
  }));
  const jr: DocumentRow[] = store.journals.map((j) => ({
    id: j.id,
    number: j.number,
    type: "journal",
    date: j.date,
    party_name: "",
    memo: j.memo,
    amount: iqd(j.total),
    status: j.reversed ? "void" : "posted",
    created_by: "نگار",
    lines: j.lines?.length ?? 2,
    reversible: !j.reversed && !j.mirror,
    ...(j.reversed_by ? { reversed_by: j.reversed_by } : {}),
  }));
  return [...inv, ...pay, ...jr].sort((a, b) =>
    a.date < b.date ? 1 : a.date > b.date ? -1 : b.number.localeCompare(a.number),
  );
}

function postedSales(store: Store, from?: string, to?: string): Invoice[] {
  return store.invoices.filter(
    (i) => i.kind === "sale" && i.status === "posted" && (!from || i.date >= from) && (!to || i.date <= to),
  );
}

/** G-A25: the currency of a provider/terminal cash account; a different requested `unit` is a validation error. */
function accountUnit(store: Store, accountId: string | null, unit: string | undefined): string {
  const own = store.moneyAccounts.find((a) => a.id === accountId)?.balance.unit ?? "IQD";
  if (unit && unit.trim() && unit.trim().toUpperCase() !== own.toUpperCase()) fail("validation", "unit");
  return own;
}

function money(v: bigint): ReportCell {
  return iqd(v);
}

function runReport(store: Store, id: string, from: string, to: string): ReportResult {
  const base = { id, from: isoDate(from), to: isoDate(to) };
  const leaves = store.accounts.filter((a) => !a.is_group);
  const inRange = (date: string) => date >= from && date <= to;
  switch (id) {
    case "vat": {
      let output = 0n;
      let input_ = 0n;
      const rows = store.invoices
        .filter((i) => i.status === "posted" && big(i.tax) !== 0n && inRange(i.date))
        .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number))
        .map((i) => {
          const sale = i.kind.startsWith("sale");
          const sign = i.kind.endsWith("_return") ? -1n : 1n;
          const tax = sign * big(i.tax);
          const out = sale ? tax : 0n;
          const paid = sale ? 0n : tax;
          output += out;
          input_ += paid;
          return {
            date: i.date,
            number: i.number,
            name: i.party_name,
            amount: iqd(sign * (big(i.total) - big(i.tax))),
            output_tax: iqd(out),
            input_tax: iqd(paid),
            payable: iqd(out - paid),
          };
        });
      return {
        ...base,
        chart: null,
        columns: [
          { key: "date", label: "date", kind: "date" },
          { key: "number", label: "number", kind: "text" },
          { key: "name", label: "contact", kind: "text" },
          { key: "amount", label: "net_amount", kind: "money" },
          { key: "output_tax", label: "output_tax", kind: "money" },
          { key: "input_tax", label: "input_tax", kind: "money" },
          { key: "payable", label: "tax_payable", kind: "money" },
        ],
        rows,
        totals: {
          date: "",
          number: "",
          name: "",
          amount: "",
          output_tax: iqd(output),
          input_tax: iqd(input_),
          payable: iqd(output - input_),
        },
      };
    }
    case "value_dates": {
      return {
        ...base,
        columns: [
          { key: "name", label: "name", kind: "text" },
          { key: "due", label: "due", kind: "money" },
          { key: "tomorrow", label: "tomorrow", kind: "money" },
          { key: "later", label: "later", kind: "money" },
          { key: "total", label: "total", kind: "money" },
        ],
        rows: [],
        totals: { name: "", due: iqd(0n), tomorrow: iqd(0n), later: iqd(0n), total: iqd(0n) },
        chart: null,
      };
    }
    case "currency_split": {
      const total = store.moneyAccounts.reduce((s, a) => s + big(a.balance), 0n);
      return {
        ...base,
        columns: [
          { key: "currency", label: "currency", kind: "text" },
          { key: "accounts", label: "accounts", kind: "text" },
          { key: "balance", label: "balance", kind: "money" },
        ],
        rows: [{ currency: "IQD", accounts: String(store.moneyAccounts.length), balance: iqd(total) }],
        totals: {},
        chart: null,
      };
    }
    case "cheque_status": {
      let total = 0n;
      const rows = store.cheques
        .filter((c) => c.status === "bounced" || (c.due_date >= from && c.due_date <= to))
        .map((c) => {
          total += big(c.amount);
          return {
            number: c.number,
            party: c.party_name,
            bank: c.bank,
            due_date: c.due_date,
            direction: c.direction,
            status: c.status,
            amount: c.amount,
          };
        });
      return {
        ...base,
        columns: [
          { key: "number", label: "number", kind: "text" },
          { key: "party", label: "party", kind: "text" },
          { key: "bank", label: "bank", kind: "text" },
          { key: "due_date", label: "due_date", kind: "date" },
          { key: "direction", label: "direction", kind: "enum" },
          { key: "status", label: "status", kind: "enum" },
          { key: "amount", label: "amount", kind: "money" },
        ],
        rows,
        totals: { number: "", amount: iqd(total) },
        chart: null,
      };
    }
    case "item_performance": {
      const side = (kind: "sale" | "purchase") =>
        store.invoices.filter(
          (i) => i.kind === kind && i.status === "posted" && (!from || i.date >= from) && (!to || i.date <= to),
        );
      const acc = new Map<string, { bq: bigint; bn: bigint; sq: bigint; sn: bigint }>();
      const cell = (name: string) => {
        const c = acc.get(name) ?? { bq: 0n, bn: 0n, sq: 0n, sn: 0n };
        acc.set(name, c);
        return c;
      };
      for (const inv of side("purchase"))
        for (const l of inv.lines) {
          const c = cell(l.item_name);
          c.bq += BigInt(l.qty);
          c.bn += big(l.total);
        }
      for (const inv of side("sale"))
        for (const l of inv.lines) {
          const c = cell(l.item_name);
          c.sq += BigInt(l.qty);
          c.sn += big(l.total);
        }
      const avg = (n: bigint, q: bigint) => (q > 0n ? (n + q / 2n) / q : null);
      let bought = 0n;
      let sold = 0n;
      const rows = [...acc.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, c]) => {
          bought += c.bn;
          sold += c.sn;
          const ab = avg(c.bn, c.bq);
          const sl = avg(c.sn, c.sq);
          return {
            name,
            bought_qty: String(c.bq),
            bought: money(c.bn),
            avg_buy: ab === null ? "" : money(ab),
            sold_qty: String(c.sq),
            sold: money(c.sn),
            avg_sell: sl === null ? "" : money(sl),
            margin: ab === null || sl === null ? "" : money(sl - ab),
          };
        });
      return {
        ...base,
        columns: [
          { key: "name", label: "item", kind: "text" },
          { key: "bought_qty", label: "bought_qty", kind: "qty" },
          { key: "bought", label: "bought", kind: "money" },
          { key: "avg_buy", label: "avg_buy", kind: "money" },
          { key: "sold_qty", label: "sold_qty", kind: "qty" },
          { key: "sold", label: "sold", kind: "money" },
          { key: "avg_sell", label: "avg_sell", kind: "money" },
          { key: "margin", label: "margin", kind: "money" },
        ],
        rows,
        totals: { name: "", bought: money(bought), sold: money(sold) },
        chart: null,
      };
    }
    case "bank_accounts": {
      const rows = store.moneyAccounts
        .filter((a) => a.kind === "bank")
        .map((a) => ({
          name: a.name,
          account_no: a.account_no ?? "",
          opening: iqd(0n),
          money_in: iqd(big(a.balance) > 0n ? big(a.balance) : 0n),
          money_out: iqd(0n),
          closing: a.balance,
        }));
      return {
        ...base,
        columns: [
          { key: "name", label: "bank", kind: "text" },
          { key: "account_no", label: "account_no", kind: "text" },
          { key: "opening", label: "opening", kind: "money" },
          { key: "money_in", label: "money_in", kind: "money" },
          { key: "money_out", label: "money_out", kind: "money" },
          { key: "closing", label: "closing", kind: "money" },
        ],
        rows,
        totals: null,
        chart: null,
      };
    }
    case "price_archive": {
      const acc = new Map<string, { bq: bigint; bn: bigint; sq: bigint; sn: bigint }>();
      for (const inv of store.invoices) {
        if ((inv.kind !== "sale" && inv.kind !== "purchase") || inv.status !== "posted") continue;
        if ((from && inv.date < from) || (to && inv.date > to)) continue;
        for (const l of inv.lines) {
          const key = `${l.item_name}|${inv.date}`;
          const c = acc.get(key) ?? { bq: 0n, bn: 0n, sq: 0n, sn: 0n };
          acc.set(key, c);
          if (inv.kind === "purchase") {
            c.bq += BigInt(l.qty);
            c.bn += big(l.total);
          } else {
            c.sq += BigInt(l.qty);
            c.sn += big(l.total);
          }
        }
      }
      const avg = (n: bigint, q: bigint) => (q > 0n ? money((n + q / 2n) / q) : "");
      const rows = [...acc.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([key, c]) => {
          const at = key.lastIndexOf("|");
          return {
            name: key.slice(0, at),
            date: key.slice(at + 1),
            avg_buy: avg(c.bn, c.bq),
            avg_sell: avg(c.sn, c.sq),
          };
        });
      return {
        ...base,
        columns: [
          { key: "name", label: "item", kind: "text" },
          { key: "date", label: "date", kind: "date" },
          { key: "avg_buy", label: "avg_buy", kind: "money" },
          { key: "avg_sell", label: "avg_sell", kind: "money" },
        ],
        rows,
        totals: null,
        chart: null,
      };
    }
    case "party_list": {
      let total = 0n;
      const rows = store.parties
        .filter((p) => p.kind === "customer" || p.kind === "supplier" || p.kind === "both")
        .map((p) => {
          total += big(p.balance);
          return {
            code: p.code,
            name: p.name,
            group: p.group,
            phone: p.phone,
            status: p.active === false ? "hidden" : "active",
            balance: p.balance,
          };
        });
      return {
        ...base,
        columns: [
          { key: "code", label: "code", kind: "text" },
          { key: "name", label: "name", kind: "text" },
          { key: "group", label: "group", kind: "text" },
          { key: "phone", label: "phone", kind: "text" },
          { key: "status", label: "status", kind: "enum" },
          { key: "balance", label: "balance", kind: "money" },
        ],
        rows,
        totals: { code: "", balance: iqd(total) },
        chart: null,
      };
    }
    case "daybook": {
      const list = store.journals.filter((j) => inRange(j.date)).sort((a, b) => a.date.localeCompare(b.date));
      return {
        ...base,
        columns: [
          { key: "time", label: "time", kind: "datetime" },
          { key: "number", label: "number", kind: "text" },
          { key: "date", label: "date", kind: "date" },
          { key: "memo", label: "memo", kind: "text" },
          { key: "amount", label: "amount", kind: "money" },
        ],
        rows: list.map((j) => ({
          time: `${j.date}T09:00:00Z`,
          number: j.number,
          date: j.date,
          memo: j.memo,
          amount: money(j.total),
        })),
        totals: { amount: money(list.reduce((s, j) => s + j.total, 0n)) },
        chart: null,
      };
    }
    case "gold_tag_profit": {
      const rows = store.gold.tagProfit.filter((r) => inRange(r.date as string));
      const sum = (key: string) => money(rows.reduce((s, r) => s + big(r[key] as Money), 0n));
      return {
        ...base,
        columns: [
          { key: "date", label: "date", kind: "date" },
          { key: "number", label: "number", kind: "text" },
          { key: "tag", label: "tag", kind: "text" },
          { key: "name", label: "name", kind: "text" },
          { key: "weight", label: "weight", kind: "qty" },
          { key: "metal", label: "metal", kind: "money" },
          { key: "wage", label: "wage", kind: "money" },
          { key: "stone", label: "stone", kind: "money" },
          { key: "discount", label: "discount", kind: "money" },
          { key: "margin", label: "margin", kind: "money" },
        ],
        rows,
        totals: {
          metal: sum("metal"),
          wage: sum("wage"),
          stone: sum("stone"),
          discount: sum("discount"),
          margin: sum("margin"),
        },
        chart: null,
      };
    }
    case "gold_melted": {
      const rows = store.gold.melted.filter((r) => inRange(r.date as string));
      const grams = (key: string) => rows.reduce((s, r) => decStr(decAdd(s, r[key] as DecStr)), "0.000" as DecStr);
      return {
        ...base,
        columns: [
          { key: "date", label: "date", kind: "date" },
          { key: "number", label: "number", kind: "text" },
          { key: "party", label: "party", kind: "text" },
          { key: "kind", label: "kind", kind: "enum" },
          { key: "weight", label: "weight", kind: "qty" },
          { key: "purity", label: "purity", kind: "qty" },
          { key: "fine", label: "fine", kind: "qty" },
        ],
        rows,
        totals: { weight: grams("weight"), fine: grams("fine") },
        chart: null,
      };
    }
    case "gold_made_turnover": {
      return {
        ...base,
        columns: [
          { key: "date", label: "date", kind: "date" },
          { key: "pieces", label: "pieces", kind: "text" },
          { key: "weight", label: "weight", kind: "qty" },
          { key: "takings", label: "takings", kind: "money" },
          { key: "margin", label: "margin", kind: "money" },
        ],
        rows: [],
        totals: { takings: money(0n), margin: money(0n) },
        chart: null,
      };
    }
    case "gold_made_stones": {
      return {
        ...base,
        columns: [
          { key: "tag", label: "tag", kind: "text" },
          { key: "name", label: "name", kind: "text" },
          { key: "status", label: "status", kind: "text" },
          { key: "weight", label: "weight", kind: "qty" },
          { key: "stones", label: "stones", kind: "text" },
          { key: "carats", label: "carats", kind: "qty" },
        ],
        rows: [],
        totals: { pieces: "0", weight: "0", carats: "0" },
        chart: null,
      };
    }
    case "gold_melted_profit": {
      return {
        ...base,
        columns: [
          { key: "date", label: "date", kind: "date" },
          { key: "number", label: "number", kind: "text" },
          { key: "party", label: "party", kind: "text" },
          { key: "kind", label: "kind", kind: "enum" },
          { key: "fine", label: "fine", kind: "qty" },
          { key: "amount", label: "amount", kind: "money" },
          { key: "cost", label: "cost", kind: "money" },
          { key: "profit", label: "profit", kind: "money" },
        ],
        rows: [],
        totals: { cost: money(70000n), profit: money(10000n) },
        chart: null,
      };
    }
    case "gold_coin_count": {
      return {
        ...base,
        columns: [
          { key: "coin", label: "Coin", kind: "text" },
          { key: "weight", label: "Weight (g)", kind: "qty" },
          { key: "purity", label: "Purity", kind: "text" },
          { key: "count", label: "Count", kind: "qty" },
          { key: "unit_cost", label: "Unit cost", kind: "money" },
          { key: "value", label: "Stock value", kind: "money" },
          { key: "holders", label: "Holders", kind: "qty" },
        ],
        rows: [
          {
            coin: "Full coin",
            weight: "8.133",
            purity: "90.0",
            count: "12",
            unit_cost: money(500000n),
            value: money(6000000n),
            holders: "2",
          },
          {
            coin: "Half coin",
            weight: "4.066",
            purity: "90.0",
            count: "20",
            unit_cost: money(260000n),
            value: money(5200000n),
            holders: "0",
          },
        ],
        totals: { coin: "", weight: "", purity: "", count: "32", unit_cost: "", value: money(11200000n), holders: "" },
        chart: null,
      };
    }
    case "gold_position_cost": {
      return {
        ...base,
        columns: [
          { key: "item", label: "Purity", kind: "text" },
          { key: "on_hand", label: "Weight (g)", kind: "qty" },
          { key: "avg_cost", label: "Average cost (USD/g)", kind: "text" },
          { key: "cost", label: "Cost (USD)", kind: "text" },
        ],
        rows: [
          {
            item: "75",
            purity_bp: "7500",
            on_hand: "100.000",
            fine: "75.000",
            avg_cost: "45",
            cost: "4500.00",
            cost_base: "6750000",
          },
          {
            item: "90",
            purity_bp: "9000",
            on_hand: "50.000",
            fine: "45.000",
            avg_cost: "54",
            cost: "2700.00",
            cost_base: "4050000",
          },
        ],
        totals: { fine: "120.000", cost: "7200.00", cost_base: "10800000" },
        chart: null,
      };
    }
    case "gold_conditional": {
      const rows = store.gold.melted
        .filter((r) => (r.kind === "assay_waiting" || r.kind === "assayed") && inRange(r.date as string))
        .map((r): Record<string, ReportCell> => {
          const graded = r.kind === "assayed";
          return {
            date: r.date ?? "",
            number: r.number ?? "",
            party: r.party ?? "",
            lab: "Lab one",
            kind: r.kind ?? "",
            weight: r.weight ?? "",
            claimed: "760.0",
            claimed_fine: "9.500",
            purity: graded ? (r.purity ?? "") : "",
            fine: graded ? (r.fine ?? "") : "",
            change: graded ? "-0.125" : "",
          };
        });
      const sum = (key: string) =>
        rows.reduce((s, r) => decStr(decAdd(s, ((r[key] as string) || "0") as DecStr)), "0.000" as DecStr);
      return {
        ...base,
        columns: [
          { key: "date", label: "date", kind: "date" },
          { key: "number", label: "number", kind: "text" },
          { key: "party", label: "party", kind: "text" },
          { key: "lab", label: "lab", kind: "text" },
          { key: "kind", label: "kind", kind: "enum" },
          { key: "weight", label: "weight", kind: "qty" },
          { key: "claimed", label: "claimed", kind: "qty" },
          { key: "claimed_fine", label: "claimed_fine", kind: "qty" },
          { key: "purity", label: "purity", kind: "qty" },
          { key: "fine", label: "fine", kind: "qty" },
          { key: "change", label: "change", kind: "qty" },
        ],
        rows,
        totals: { weight: sum("weight"), claimed_fine: sum("claimed_fine"), fine: sum("fine"), change: sum("change") },
        chart: null,
      };
    }
    case "gold_party_balances": {
      const rows = store.gold.partyBalances;
      const column = (key: string, kind: "text" | "qty" | "enum" | "money", label = key) => ({ key, label, kind });
      return {
        ...base,
        columns: [
          column("party", "text"),
          column("group", "text"),
          column("city", "text"),
          column("gold", "qty", "gold_ref"),
          column("gold_side", "enum"),
          column("silver", "qty"),
          column("silver_side", "enum"),
          column("platinum", "qty"),
          column("platinum_side", "enum"),
          column("money", "money"),
          column("money_side", "enum"),
          // G-B19: one column pair per other currency a party holds, as the server adds them
          ...[
            ...new Set(
              rows.flatMap((r) => Object.keys(r).flatMap((k) => (/^money_[A-Z]{3}$/.test(k) ? [k.slice(6)] : []))),
            ),
          ]
            .sort()
            .flatMap((code) => [
              column(`money_${code}`, "money", code),
              column(`money_${code}_side`, "enum", "money_side"),
            ]),
        ],
        rows,
        totals: {},
        chart: null,
      };
    }
    case "trial_balance": {
      let dr = 0n;
      let cr = 0n;
      const rows = leaves
        .filter((a) => big(a.balance) !== 0n)
        .map((a) => {
          const debitNature = a.type === "asset" || a.type === "expense";
          const v = big(a.balance);
          if (debitNature) dr += v;
          else cr += v;
          return {
            code: a.code,
            name: a.name,
            debit: money(debitNature ? v : 0n),
            credit: money(debitNature ? 0n : v),
          };
        });
      return {
        ...base,
        columns: [
          { key: "code", label: "code", kind: "text" },
          { key: "name", label: "account", kind: "text" },
          { key: "debit", label: "debit", kind: "money" },
          { key: "credit", label: "credit", kind: "money" },
        ],
        rows,
        totals: { code: "", name: "", debit: money(dr), credit: money(cr) },
        chart: null,
      };
    }
    case "profit_loss": {
      const income = leaves.filter((a) => a.type === "income");
      const expense = leaves.filter((a) => a.type === "expense");
      const ti = income.reduce((s, a) => s + big(a.balance), 0n);
      const te = expense.reduce((s, a) => s + big(a.balance), 0n);
      return {
        ...base,
        columns: [
          { key: "name", label: "account", kind: "text" },
          { key: "amount", label: "amount", kind: "money" },
        ],
        rows: [
          ...income.map((a) => ({ name: a.name, amount: a.balance })),
          ...expense.map((a) => ({ name: a.name, amount: iqd(-big(a.balance)) })),
        ],
        totals: { name: "", amount: money(ti - te) },
        chart: { kind: "bar", label_key: "name", value_key: "amount" },
      };
    }
    case "balance_sheet": {
      const groups = store.accounts.filter((a) => a.is_group && a.parent_id !== null);
      return {
        ...base,
        columns: [
          { key: "name", label: "account", kind: "text" },
          { key: "amount", label: "amount", kind: "money" },
        ],
        rows: [
          ...groups.map((g) => ({ name: g.name, amount: g.balance })),
          ...store.accounts
            .filter((a) => a.parent_id !== null && ["acc-2", "acc-3"].includes(a.parent_id))
            .map((a) => ({ name: a.name, amount: a.balance })),
        ],
        totals: null,
        chart: { kind: "donut", label_key: "name", value_key: "amount" },
      };
    }
    case "sales_by_item": {
      const map = new Map<string, { qty: bigint; amount: bigint }>();
      for (const inv of postedSales(store, from, to))
        for (const l of inv.lines) {
          const cur = map.get(l.item_name) ?? { qty: 0n, amount: 0n };
          cur.qty += BigInt(l.qty);
          cur.amount += big(l.total);
          map.set(l.item_name, cur);
        }
      const rows = [...map.entries()]
        .sort((a, b) => (b[1].amount > a[1].amount ? 1 : -1))
        .map(([name, v]) => ({ name, qty: String(v.qty), amount: money(v.amount) }));
      const total = rows.reduce((s, x) => s + big(x.amount as { minor: string } & ReportCell & { unit: string }), 0n);
      return {
        ...base,
        columns: [
          { key: "name", label: "item", kind: "text" },
          { key: "qty", label: "qty", kind: "qty" },
          { key: "amount", label: "amount", kind: "money" },
        ],
        rows,
        totals: { name: "", qty: "", amount: money(total) },
        chart: { kind: "bar", label_key: "name", value_key: "amount" },
      };
    }
    case "sales_by_customer": {
      const map = new Map<string, { count: number; amount: bigint }>();
      for (const inv of postedSales(store, from, to)) {
        const cur = map.get(inv.party_name) ?? { count: 0, amount: 0n };
        cur.count += 1;
        cur.amount += big(inv.total);
        map.set(inv.party_name, cur);
      }
      const rows = [...map.entries()]
        .sort((a, b) => (b[1].amount > a[1].amount ? 1 : -1))
        .map(([name, v]) => ({ name, count: String(v.count), amount: money(v.amount) }));
      return {
        ...base,
        columns: [
          { key: "name", label: "customer", kind: "text" },
          { key: "count", label: "invoices", kind: "qty" },
          { key: "amount", label: "amount", kind: "money" },
        ],
        rows,
        totals: null,
        chart: { kind: "bar", label_key: "name", value_key: "amount" },
      };
    }
    case "stock_movement":
      return {
        ...base,
        columns: [
          { key: "code", label: "code", kind: "text" },
          { key: "name", label: "item", kind: "text" },
          { key: "opening", label: "opening", kind: "qty" },
          { key: "in", label: "qty_in", kind: "qty" },
          { key: "out", label: "qty_out", kind: "qty" },
          { key: "closing", label: "on_hand", kind: "qty" },
        ],
        rows: stockMovement(store, from, to),
        totals: null,
        chart: null,
      };
    case "stock_valuation": {
      let total = 0n;
      const rows = store.items.map((i) => {
        const value = big(i.cost) * BigInt(i.on_hand);
        total += value;
        return { code: i.code, name: i.name, qty: i.on_hand, cost: i.cost, value: money(value) };
      });
      return {
        ...base,
        columns: [
          { key: "code", label: "code", kind: "text" },
          { key: "name", label: "item", kind: "text" },
          { key: "qty", label: "on_hand", kind: "qty" },
          { key: "cost", label: "unit_cost", kind: "money" },
          { key: "value", label: "value", kind: "money" },
        ],
        rows,
        totals: { code: "", name: "", qty: "", cost: "", value: money(total) },
        chart: null,
      };
    }
    case "cash_flow": {
      const now = store.now();
      const rows = Array.from({ length: 6 }, (_, n) => {
        const start = monthStart(now, n - 5);
        const end = monthStart(now, n - 4);
        const inMonth = (d: string) => d >= iso(start) && d < iso(end);
        const inflow = store.payments
          .filter((p) => p.kind === "receipt" && inMonth(p.date))
          .reduce((s, p) => s + big(p.amount), 0n);
        const outflow = store.payments
          .filter((p) => p.kind === "payment" && inMonth(p.date))
          .reduce((s, p) => s + big(p.amount), 0n);
        return { month: iso(start), inflow: money(inflow), outflow: money(outflow), net: money(inflow - outflow) };
      });
      return {
        ...base,
        columns: [
          { key: "month", label: "month", kind: "date" },
          { key: "inflow", label: "inflow", kind: "money" },
          { key: "outflow", label: "outflow", kind: "money" },
          { key: "net", label: "net", kind: "money" },
        ],
        rows,
        totals: null,
        chart: { kind: "line", label_key: "month", value_key: "net" },
      };
    }
    case "aged_receivables": {
      const t = store.now();
      const rows = store.parties
        .filter((p) => big(p.balance) > 0n)
        .map((p) => {
          const open = store.invoices.filter(
            (i) => i.party_id === p.id && i.kind === "sale" && i.status === "posted" && i.pay_status !== "paid",
          );
          const bucket = [0n, 0n, 0n, 0n];
          for (const inv of open) {
            const age = Math.floor((t.getTime() - new Date(`${inv.date}T12:00:00`).getTime()) / 86_400_000);
            const due = big(inv.total) - big(inv.paid);
            const index = age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3;
            bucket[index] = (bucket[index] ?? 0n) + due;
          }
          return {
            name: p.name,
            d30: money(bucket[0] ?? 0n),
            d60: money(bucket[1] ?? 0n),
            d90: money(bucket[2] ?? 0n),
            older: money(bucket[3] ?? 0n),
            total: p.balance,
          };
        });
      return {
        ...base,
        columns: [
          { key: "name", label: "customer", kind: "text" },
          { key: "d30", label: "d0_30", kind: "money" },
          { key: "d60", label: "d31_60", kind: "money" },
          { key: "d90", label: "d61_90", kind: "money" },
          { key: "older", label: "d90_plus", kind: "money" },
          { key: "total", label: "total", kind: "money" },
        ],
        rows,
        totals: null,
        chart: { kind: "bar", label_key: "name", value_key: "total" },
      };
    }
    case "sales_daily": {
      const rows: Record<string, ReportCell>[] = [];
      for (let d = addDays(new Date(`${from}T12:00:00`), 0); iso(d) <= to; d = addDays(d, 1)) {
        const day = iso(d);
        const list = postedSales(store, day, day);
        rows.push({
          date: day,
          count: String(list.length),
          amount: money(list.reduce((s, i) => s + big(i.total), 0n)),
        });
      }
      return {
        ...base,
        columns: [
          { key: "date", label: "date", kind: "date" },
          { key: "count", label: "invoices", kind: "qty" },
          { key: "amount", label: "amount", kind: "money" },
        ],
        rows,
        totals: null,
        chart: { kind: "line", label_key: "date", value_key: "amount" },
      };
    }
    default:
      throw new MockFailure(errorEnvelope("report.unknown", "not_found", { params: { id } }));
  }
}

function ledger(store: Store, accountId: string): LedgerLine[] {
  const acc = store.accounts.find((a) => a.id === accountId);
  if (!acc) return [];
  type Raw = Omit<LedgerLine, "balance">;
  const raw: Raw[] = [];
  const add = (r: Raw) => raw.push(r);
  for (const p of store.payments) {
    if (p.account_id === accountId)
      add({
        date: p.date,
        doc_no: p.number,
        doc_type: p.kind,
        memo: p.party_name,
        debit: p.kind === "receipt" ? p.amount : iqd(0),
        credit: p.kind === "receipt" ? iqd(0) : p.amount,
      });
    if (acc.code === "1200" && p.kind === "receipt")
      add({ date: p.date, doc_no: p.number, doc_type: "receipt", memo: p.party_name, debit: iqd(0), credit: p.amount });
    if (acc.code === "2100" && p.kind === "payment")
      add({ date: p.date, doc_no: p.number, doc_type: "payment", memo: p.party_name, debit: p.amount, credit: iqd(0) });
  }
  for (const i of store.invoices.filter((x) => x.status === "posted")) {
    const sale = i.kind.startsWith("sale");
    const doc = { date: i.date, doc_no: i.number, doc_type: sale ? "sale" : "purchase", memo: i.party_name } as const;
    // an invoice credits income or the supplier and debits the party or stock; a return swaps the sides
    const back = i.kind.endsWith("_return");
    if (acc.code === (sale ? "4100" : "2100"))
      add({ ...doc, debit: back ? i.total : iqd(0), credit: back ? iqd(0) : i.total });
    if (acc.code === (sale ? "1200" : "1300"))
      add({ ...doc, debit: back ? iqd(0) : i.total, credit: back ? i.total : iqd(0) });
  }
  raw.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const debitNature = acc.type === "asset" || acc.type === "expense";
  const movement = raw.reduce((s, x) => s + (big(x.debit) - big(x.credit)) * (debitNature ? 1n : -1n), 0n);
  let running = big(acc.balance) - movement;
  const opening: LedgerLine = {
    date: raw[0]?.date ?? today(store),
    doc_no: "",
    doc_type: "journal",
    memo: "opening",
    debit: iqd(0),
    credit: iqd(0),
    balance: iqd(running),
  };
  const lines = raw.map((x) => {
    running += (big(x.debit) - big(x.credit)) * (debitNature ? 1n : -1n);
    return { ...x, balance: iqd(running) };
  });
  return [opening, ...lines];
}

/** As the server does: a buy price in another currency is kept in the books' own, with what was typed. */
function costInBase(store: Store, input: In<"core.item.create">): Pick<Item, "cost" | "buy"> {
  const unit = input.cost_unit;
  // only the shop edition: gold and general keep the currency the cost was typed in
  if (unit && editionOf(store) !== "inventory") return { cost: { unit, minor: input.cost_minor }, buy: null };
  if (!unit || unit === baseCode() || BigInt(input.cost_minor) === 0n)
    return { cost: iqd(BigInt(input.cost_minor)), buy: null };
  const rate = input.cost_rate || store.settings.rates.find((r) => r.code === unit)?.rate || "";
  if (!rate) fail("money.rate_missing", "cost_rate");
  return {
    cost: iqd(mockConvert(BigInt(input.cost_minor), unit, rate, baseCode())),
    buy: { price: { unit, minor: input.cost_minor }, rate: decStr(rate) },
  };
}

/** A shop's base currency is fixed once something is booked. */
function currencyLocked(store: Store): boolean {
  return (
    editionOf(store) === "inventory" && (store.payments.length > 0 || store.invoices.some((i) => i.status !== "draft"))
  );
}

function priceLines(store: Store, draft: In<"core.invoice.save">): InvoiceLine[] {
  return draft.lines.map((l, n) => {
    const item = store.items.find((i) => i.id === l.item_id);
    const told = editionOf(store) === "inventory" ? (l.description?.trim() ?? "") : "";
    const words = l.item_id ? "" : told;
    if (!item && !words) fail("invoice.line.item_required", `lines.${n}.item_id`);
    const size = l.pack ? (l.pack_size ?? item?.pack?.size ?? "") : "";
    if (l.pack && !size) fail("invoice.line.no_pack", `lines.${n}.pack_size`);
    const taxRate = l.tax_rate ?? item?.tax_rate;
    if (!/^\d+(\.\d+)?$/.test(l.qty) || Number(l.qty) <= 0) fail("invoice.line.qty_positive", `lines.${n}.qty`);
    const price = BigInt(l.unit_price_minor ?? "0");
    const discount = BigInt(l.discount_minor ?? "0");
    const [whole = "0", frac = ""] = l.qty.split(".");
    const scale = 10n ** BigInt(frac.length);
    const gross = (price * BigInt(`${whole}${frac}`)) / scale;
    const sale = draft.kind === "sale";
    const seller = sale ? store.parties.find((p) => p.id === l.seller_id && p.kind === "employee") : undefined;
    if (sale && l.seller_id && !seller) fail("validation", `lines.${n}.seller_id`);
    if (sale && !seller && store.settings.company.seller_required) fail("required", `lines.${n}.seller_id`);
    return {
      seq: n + 1,
      ...(l.return_seq ? { return_seq: l.return_seq } : {}),
      ...(seller ? { seller_id: seller.id, seller_name: seller.name } : {}),
      item_id: item?.id ?? "",
      item_name: item?.name ?? words,
      ...(told ? { description: told } : {}),
      ...(taxRate ? { tax_rate: taxRate } : {}),
      unit: item?.unit ?? "piece",
      ...(size ? inUnits(l, size) : { qty: decStr(l.qty), unit_price: iqd(price) }),
      discount: iqd(discount),
      total: iqd(gross - discount),
      ...(l.settle_date ? { settle_date: l.settle_date } : {}),
    };
  });
}

/** A return line without a price takes its part of the line it gives back, as the server prices it. */
function asBought(store: Store, draft: In<"core.invoice.save">): In<"core.invoice.save"> {
  const origin = store.invoices.find((i) => i.id === draft.return_of);
  if (!origin || editionOf(store) !== "inventory") return draft;
  return {
    ...draft,
    lines: draft.lines.map((l) => {
      const at = origin.lines.findIndex((o, n) =>
        l.return_seq ? (o.seq ?? n + 1) === l.return_seq : o.item_id === l.item_id,
      );
      const was = origin.lines[at];
      if (!was || was.item_id !== l.item_id) return l;
      const named = { ...l, return_seq: was.seq ?? at + 1 };
      if (l.unit_price_minor !== undefined) return named;
      const share = (minor: string) => String(Math.floor((Number(minor) * Number(l.qty)) / Number(was.qty)));
      return {
        ...(was.tax_rate ? { tax_rate: was.tax_rate } : {}),
        ...named,
        unit_price_minor: was.unit_price.minor,
        discount_minor: intStr(share(was.discount.minor)),
      };
    }),
  };
}

/** Which way a posted invoice moves what the party owes us. */
const owedSign = (kind: Invoice["kind"]) => (kind === "sale" || kind === "purchase_return" ? 1n : -1n);

const summaryOf = (i: Invoice) =>
  omit(i, [
    "lines",
    "payments",
    "subtotal",
    "discount",
    "tax",
    "notes",
    "return_of",
    "doc_unit",
    "rate",
    "rate_source",
    "rate_at",
    "doc_total",
  ]);

const returnsOf = (store: Store, id: string) =>
  store.invoices.filter((i) => i.return_of?.id === id && i.status !== "void");

function returnable(store: Store, invoice: Invoice) {
  const left = new Map<string, number>();
  for (const l of invoice.lines) left.set(l.item_id, (left.get(l.item_id) ?? 0) + Number(l.qty));
  for (const r of returnsOf(store, invoice.id))
    for (const l of r.lines) left.set(l.item_id, (left.get(l.item_id) ?? 0) - Number(l.qty));
  return [...left]
    .filter(([, q]) => q > 0)
    .map(([item_id, q]) => ({ item_id, qty: decStr(String(Number(q.toFixed(6)))) }));
}

/** What returns have not taken of each line: those that name it, then the rest in item order. */
function leftByLine(store: Store, invoice: Invoice) {
  const left = invoice.lines.map((l) => Number(l.qty));
  const given = returnsOf(store, invoice.id).flatMap((r) => r.lines);
  for (const l of [...given.filter((g) => g.return_seq), ...given.filter((g) => !g.return_seq)]) {
    let need = Number(l.qty);
    invoice.lines.forEach((o, n) => {
      if (o.item_id !== l.item_id || (l.return_seq && (o.seq ?? n + 1) !== l.return_seq)) return;
      const take = Math.min(need, left[n] ?? 0);
      left[n] = (left[n] ?? 0) - take;
      need -= take;
    });
  }
  return left.map((q) => decStr(String(Number(q.toFixed(6)))));
}

function partyBy(store: Store, id: string): Party {
  const p = store.parties.find((x) => x.id === id);
  if (!p) fail("party.required", "party_id");
  return p;
}

/** Foreign money held with its average cost: oldest transfers first, each sale takes its share out. */
function exchangePosition(store: Store): Out<"core.exchange.position"> {
  const held = new Map<string, { held: bigint; cost: bigint }>();
  let realised = 0n;
  for (const p of [...store.payments].reverse()) {
    if (!p.received || p.status !== "posted") continue;
    const [give, got] = [BigInt(p.amount.minor), BigInt(p.received.minor)];
    const sold = p.amount.unit !== "IQD";
    const unit = sold ? p.amount.unit : p.received.unit;
    const at = held.get(unit) ?? { held: 0n, cost: 0n };
    if (sold) {
      const cost = at.held > 0n ? (at.cost * give) / at.held : got;
      realised += got - cost;
      held.set(unit, { held: at.held - give, cost: at.cost - cost });
    } else held.set(unit, { held: at.held + got, cost: at.cost + give });
  }
  return {
    positions: [...held].map(([unit, v]) => ({
      unit,
      held: { unit, minor: iqd(v.held).minor },
      cost: iqd(v.cost),
      rate: iqd(v.held > 0n ? (v.cost * 100n) / v.held : 0n),
    })),
    realised: iqd(realised),
  };
}

/** The rate each currency was last revalued at (D23): asking again at the same rate has nothing to restate. */
const revaluations = new WeakMap<Store, Map<string, string>>();
function revalued(store: Store): Map<string, string> {
  let m = revaluations.get(store);
  if (!m) revaluations.set(store, (m = new Map()));
  return m;
}

/** What revaluing one foreign currency at a rate would change on what is held in it. */
function revaluation(store: Store, input: In<"core.fx.revalue_preview">): Out<"core.fx.revalue_preview"> {
  const unit = input.unit.trim().toUpperCase();
  const rate = Number(input.rate);
  if (!(rate > 0)) fail("money.rate_positive", "rate");
  if (unit === baseCode()) fail("money.revalue_base_unit", "unit");
  const position = exchangePosition(store).positions.find((p) => p.unit === unit);
  const held = BigInt(position?.held.minor ?? "0");
  const old = BigInt(position?.cost.minor ?? "0");
  const worth = BigInt(Math.round((Number(held) / 100) * rate));
  const same = revalued(store).get(unit) === String(input.rate);
  const rows =
    held === 0n || worth === old || same
      ? []
      : [
          {
            account_id: `fx-${unit}`,
            account: unit,
            party_id: null,
            held: position!.held,
            old_value: iqd(old),
            new_value: iqd(worth),
            difference: iqd(worth - old),
          },
        ];
  const total = rows.reduce((sum, r) => sum + BigInt(r.difference.minor), 0n);
  return { unit, date: input.date, rate: String(input.rate), rows, total: iqd(total) };
}

function logAudit(
  store: Store,
  action: Out<"core.audit.list">["items"][number]["action"],
  entity: string,
  data?: unknown,
) {
  store.audit.unshift({
    id: `au-${store.audit.length + 1}`,
    at: store.now().toISOString(),
    user: "سامان (مدیر)",
    user_id: "usr-1",
    action,
    entity,
    kind: "",
    doc_id: "",
    device: "Chrome · Windows",
    data,
  });
}

/** The audit view: newest first, filtered by user, UTC day range, document kind and id, paged by cursor. */
function auditPage(all: Out<"core.audit.list">["items"], q: In<"core.audit.list">): Out<"core.audit.list"> {
  const size = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const day = (at: string) => at.slice(0, 10);
  const rows = all
    .filter((e) => !q.user_id || e.user_id === q.user_id)
    .filter((e) => !q.from || day(e.at) >= q.from)
    .filter((e) => !q.to || day(e.at) <= q.to)
    .filter((e) => !q.kind || e.kind === q.kind)
    .filter((e) => !q.doc_id || e.doc_id === q.doc_id);
  const start = q.before_id ? rows.findIndex((e) => e.id === q.before_id) + 1 : 0;
  const items = rows.slice(start, start + size);
  const more = start + size < rows.length;
  return { items, next_before_id: more ? (items[items.length - 1]?.id ?? null) : null };
}

/** `{ field: [old, new] }` for the fields an edit really changed, as the engine audit keeps them. */
function changesOf(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes = Object.fromEntries(
    Object.keys(after)
      .filter((k) => ["string", "number", "boolean"].includes(typeof after[k]) && before[k] !== after[k])
      .map((k) => [k, [before[k] ?? null, after[k]]]),
  );
  return { changes };
}

/** The contact log of one mock store. */

type ClubRow = {
  id: string;
  party: string;
  date: IsoDate;
  points: number;
  note: string;
  kind?: "adjust" | "earn" | "redeem" | "reverse";
  source?: string;
};
function clubView(all: ClubRow[], id: string) {
  const rows = all.filter((r) => r.party === id).sort((a, b) => b.date.localeCompare(a.date));
  return {
    balance: String(rows.reduce((a, r) => a + r.points, 0)),
    rows: rows.map((r) => ({
      id: r.id,
      date: r.date,
      points: String(r.points),
      note: r.note,
      kind: r.kind ?? "adjust",
      source: r.source ?? "",
    })),
  };
}
const clubLog = new WeakMap<object, ClubRow[]>();
/** Club discount (minor units) taken on a posted sale, by invoice id: convert hands it back like the server. */
const clubTaken = new WeakMap<object, Map<string, bigint>>();
/** Points that count towards a level: positive hand or earn rows only. */
const earnedOf = (r: ClubRow) => (r.points > 0 && (r.kind ?? "adjust") !== "reverse" ? r.points : 0);
const reminderRule = new WeakMap<object, Out<"core.instalment.reminder_settings">>();
/** Instalment lines already reminded for a due date, per store (`line:due`). */
const reminded = new WeakMap<object, Set<string>>();
const clubRule = new WeakMap<object, Out<"core.club.rules">>();
const levelOf = (rule: Out<"core.club.rules">, earned: number) =>
  [...rule.levels].reverse().find((l) => Number(l.min_points) <= earned)?.name ?? null;
// G2 card terminal: terminals, attempts and the append-only log (fake adapter only).
const posTerminals = new WeakMap<object, Out<"core.pos.terminals">>();
const posAttempts = new WeakMap<object, Out<"core.pos.attempts">>();
const posLog = new WeakMap<object, Out<"core.pos.log">>();

const payProviders = new WeakMap<object, Out<"core.paylink.providers">>();
const payTxns = new WeakMap<object, Out<"core.paylink.list">>();
const callLog = new WeakMap<object, (PartyCall & { party: string })[]>();

const filledProfile = (profile: PartyProfile = {}): PartyProfile =>
  Object.fromEntries(Object.entries(profile).filter(([, v]) => v));

const ATT_MAX_PER_OWNER = 10;

/** A cheap deterministic 64-hex stand-in for SHA-256: the twin only needs "same bytes, same id". */
function mockHash(text: string): string {
  let out = "";
  for (let seed = 0; seed < 4; seed++) {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    out += (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }
  return out;
}

/** The file type from its first bytes, as the server does (never from the name). */
function sniffType(b64: string): string | null {
  let head: string;
  try {
    head = atob(b64.slice(0, 24));
  } catch {
    return null;
  }
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("\x89PNG")) return "image/png";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  if (head.startsWith("%PDF")) return "application/pdf";
  return null;
}

type MockBlob = { sha: string; mime: string; size: number; data_url: string; thumb: string | null };

/** Mock twin of the attachment capabilities (same rules as the server: dedupe, limits, never deleted). */
function attachmentMock(
  store: Store,
): Pick<
  CoreHandlers,
  | "core.attachment.check"
  | "core.attachment.add"
  | "core.attachment.list"
  | "core.attachment.get"
  | "core.attachment.hide"
  | "core.attachment.supersede"
  | "core.attachment.counts"
> {
  const blobs = new Map<string, MockBlob>();
  const links: Out<"core.attachment.add">["link"][] = [];
  let seq = 0;
  const limits = () => ({
    mb: store.settings.attachments?.max_mb ?? 10,
    files: store.settings.attachments?.max_files ?? ATT_MAX_PER_OWNER,
  });
  /** As the server: closed from the owner record's own date, never from what the client says. */
  const ownerClosed = (kind: string, id: string): boolean => {
    const date =
      kind === "journal"
        ? store.journals.find((j) => j.id === id)?.date
        : kind === "invoice"
          ? store.invoices.find((i) => i.id === id)?.date
          : kind === "payment"
            ? store.payments.find((p) => p.id === id)?.date
            : undefined;
    if (!date) return false;
    const month = store.periods.find((p) => p.month.slice(0, 7) === date.slice(0, 7));
    return !!month && month.status !== "open";
  };
  const put = (input: In<"core.attachment.add">, superseding?: string): Out<"core.attachment.add"> => {
    const mime = sniffType(input.data_base64);
    if (!mime) fail("attachment.type_not_allowed", "content_type");
    const size = Math.floor((input.data_base64.length * 3) / 4);
    if (size > limits().mb * 1024 * 1024) fail("attachment.too_large", "data_base64");
    const sha = mockHash(input.data_base64);
    const same = links.find(
      (l) => l.owner_kind === input.owner_kind && l.owner_id === input.owner_id && l.sha256 === sha && !l.hidden,
    );
    if (same) return { link: same, duplicate: true, also_on: [] };
    const live = links.filter((l) => l.owner_kind === input.owner_kind && l.owner_id === input.owner_id && !l.hidden);
    if (live.length >= limits().files && !superseding) fail("attachment.too_many");
    if (!blobs.has(sha)) {
      blobs.set(sha, {
        sha,
        mime,
        size,
        data_url: `data:${mime};base64,${input.data_base64}`,
        thumb: input.thumb_base64 ? `data:image/jpeg;base64,${input.thumb_base64}` : null,
      });
    }
    const also_on = links
      .filter(
        (l) => l.sha256 === sha && !l.hidden && !(l.owner_kind === input.owner_kind && l.owner_id === input.owner_id),
      )
      .map((l) => ({ owner_kind: l.owner_kind, owner_id: l.owner_id }));
    const link: Out<"core.attachment.add">["link"] = {
      id: `att-${++seq}`,
      owner_kind: input.owner_kind,
      owner_id: input.owner_id,
      sha256: sha,
      role: input.role ?? "other",
      name: input.name,
      caption: input.caption ?? null,
      mime,
      size,
      hidden: false,
      hidden_reason: null,
      hidden_at: null,
      superseded_by: null,
      closed_period: ownerClosed(input.owner_kind, input.owner_id),
      created_at: new Date().toISOString(),
      locked: false,
      thumb: blobs.get(sha)?.thumb ?? null,
    };
    links.push(link);
    return { link, duplicate: false, also_on };
  };
  const hide = (id: string, reason: string, by?: string) => {
    const l = links.find((x) => x.id === id);
    if (!l) fail("attachment.not_found", "link_id");
    if (l.hidden) fail("attachment.already_hidden", "link_id");
    if (!reason.trim()) fail("attachment.reason_required", "reason");
    l.hidden = true;
    l.hidden_reason = reason.trim();
    l.hidden_at = new Date().toISOString();
    if (by) l.superseded_by = by;
    return l;
  };
  return {
    "core.attachment.check": ({ sha256s }) => ({ existing: sha256s.filter((s) => blobs.has(s)) }),
    "core.attachment.add": (input) => put(input),
    "core.attachment.list": ({ owner_kind, owner_id, include_hidden }) => ({
      links: links.filter(
        (l) => l.owner_kind === owner_kind && l.owner_id === owner_id && (include_hidden === true || !l.hidden),
      ),
      max_per_owner: limits().files,
      max_mb: limits().mb,
      closed_period: ownerClosed(owner_kind, owner_id),
      can_hide_closed: true,
    }),
    "core.attachment.get": ({ link_id }) => {
      if (link_id === SLIP.id) return SLIP.file;
      const l = links.find((x) => x.id === link_id);
      const b = l ? blobs.get(l.sha256) : undefined;
      if (!l || !b) fail("attachment.not_found", "link_id");
      return { data_url: b.data_url, name: l.name, mime: l.mime, size: l.size, sha256: l.sha256 };
    },
    "core.attachment.hide": ({ link_id, reason }) => ({ link: hide(link_id, reason) }),
    "core.attachment.supersede": ({ link_id, reason, ...file }) => {
      const old = links.find((x) => x.id === link_id);
      if (!old) fail("attachment.not_found", "link_id");
      const added = put({ ...file, owner_kind: old.owner_kind, owner_id: old.owner_id, role: old.role }, old.id);
      if (!added.duplicate) hide(old.id, reason?.trim() || "replaced", added.link.id);
      return added;
    },
    "core.attachment.counts": ({ owner_kind, owner_ids }) => ({
      counts: Object.fromEntries(
        owner_ids.map((id) => [
          id,
          links.filter((l) => l.owner_kind === owner_kind && l.owner_id === id && !l.hidden).length,
        ]),
      ),
    }),
  };
}

const posScenario = new Map<string, string>();
function posScenarioFor(amount: bigint): string {
  const r = Number(((amount % 1000n) + 1000n) % 1000n);
  return r === 900 ? "hold" : r === 901 ? "decline" : r === 902 ? "timeout" : r === 903 ? "cancel" : "approve";
}
function posTerminalList(store: Store): Out<"core.pos.terminals"> {
  const cur = posTerminals.get(store);
  if (cur) return cur;
  const acc = store.moneyAccounts.find((a) => a.kind === "bank") ?? store.moneyAccounts[0];
  const seed: Out<"core.pos.terminals"> = acc
    ? [
        {
          id: "pos-1",
          code: "FAKE1",
          label: "Fake card terminal",
          adapter: "fake",
          link: "none",
          host: "",
          port: 0,
          serial_port: "",
          terminal_id: "T0000001",
          cash_account_id: acc.id,
          active: true,
          note: "",
        },
      ]
    : [];
  posTerminals.set(store, seed);
  return seed;
}
function posLogAdd(
  store: Store,
  a: { id: string; terminal_id: string | null },
  event: string,
  state: string,
  detail: string,
) {
  const rows = posLog.get(store) ?? [];
  posLog.set(store, [
    ...rows,
    { id: `plg-${rows.length + 1}`, attempt_id: a.id, terminal_id: a.terminal_id, event, state, detail },
  ]);
}
function posFinish(
  store: Store,
  cur: Out<"core.pos.charge">,
  state: Out<"core.pos.charge">["state"],
  patch: Partial<Out<"core.pos.charge">>,
): Out<"core.pos.charge"> {
  const next = { ...cur, ...patch, state };
  posAttempts.set(
    store,
    (posAttempts.get(store) ?? []).map((r) => (r.id === cur.id ? next : r)),
  );
  posLogAdd(store, next, state, state, patch.reason ?? "");
  if (state === "approved") posLogAdd(store, next, "receipt_posted", state, patch.payment_id ?? "");
  return next;
}

export function coreHandlers(store: Store): CoreHandlers {
  const partyPhotos = new Map<string, string>();
  const linePhotos = new Map<string, string>();
  const attach = attachmentMock(store);
  const messages: Out<"core.sms.list"> = [];
  const templates: Record<string, string> = {};
  const einvoice = {
    memory_id: "",
    economic_code: "",
    test_mode: true,
    private_key_ref: "",
    certificate_ref: "",
  };
  // append-only log: events are only ever pushed
  const einvoiceEvents = new Map<string, Out<"core.einvoice.events">["events"]>();
  const logEvent = (
    id: string,
    event: Out<"core.einvoice.events">["events"][number]["event"],
    reference = "",
    errors: { code: string; message: string }[] = [],
  ) => {
    const log = einvoiceEvents.get(id) ?? [];
    log.push({ event, reference, errors, test_mode: einvoice.test_mode, at: new Date().toISOString() });
    einvoiceEvents.set(id, log);
  };
  const queueRow = (invoice_id: string) => {
    const inv = store.invoices.find((i) => i.id === invoice_id);
    const row: Out<"core.einvoice.list">["rows"][number] = {
      id: `einv-${einvoices.length + 1}`,
      invoice_id,
      invoice_number: inv?.number ?? "",
      kind: "original",
      tax_id: `${einvoice.memory_id}${String(einvoices.length + 1).padStart(16, "0")}`,
      ref_tax_id: "",
      status: "queued",
      created_on: today(store),
      reference: "",
      message: "",
    };
    einvoices.unshift(row);
    logEvent(row.id, "queued");
    return row;
  };
  const buyerOf = (invoice_id: string) =>
    String((store.invoices.find((i) => i.id === invoice_id) as unknown as { party_name?: string })?.party_name ?? "");
  const answer = (
    row: Out<"core.einvoice.list">["rows"][number],
    reply: "accepted" | "rejected" | "pending" | "error" | "unknown",
  ) => {
    const errors =
      reply === "rejected"
        ? [{ code: "FAKE-001", message: "the buyer's economic code is not registered" }]
        : reply === "error" || reply === "unknown"
          ? [{ code: "FAKE-TRANSPORT", message: "the portal did not answer" }]
          : [];
    const reference = reply === "error" ? "" : `FAKE-${row.tax_id}`;
    logEvent(row.id, reply, reference, errors);
    // an inquiry that fails leaves the state unknown: the invoice stays sent and is never resent blindly
    if (reply !== "error" && reply !== "unknown") row.status = reply === "pending" ? "sent" : reply;
    if (reference) row.reference = reference;
    row.message = errors.map((e) => `${e.code}: ${e.message}`).join("; ");
    return { id: row.id, status: row.status, event: reply, reference, errors };
  };
  const sendRow = (row: Out<"core.einvoice.list">["rows"][number]) => {
    if (!einvoice.test_mode) fail("einvoice.live_unavailable", "test_mode");
    logEvent(row.id, "sent");
    row.status = "sent";
    const buyer = buyerOf(row.invoice_id);
    return answer(
      row,
      buyer.includes("FAKE-REJECT")
        ? "rejected"
        : buyer.includes("FAKE-PENDING")
          ? "pending"
          : buyer.includes("FAKE-FAIL")
            ? "error"
            : "accepted",
    );
  };
  const einvoices: Out<"core.einvoice.list">["rows"] = [];
  const open = (id: string) =>
    einvoices.some((e) => e.invoice_id === id && e.status !== "rejected" && e.status !== "cancelled");
  const handlers: CoreHandlers = {
    "core.system.hello": () => ({
      company_name: store.companyName,
      business_date: today(store),
      open_documents: intStr("12"),
      sample_amount: iqd(1_250_000_000),
      server_version: MOCK_BACKEND_MARKER,
      gold_enabled: store.goldEnabled,
      edition_profile: editionOf(store),
      // the server's rule in Sales & Inventory
      sees_cost: demoRoles().some((r) => ["owner", "admin", "stock.manager", "trade.manager"].includes(r)),
    }),
    "core.system.update": () => ({
      available: false,
      version: "0.8.0",
      current: "0.8.0",
      notes: [],
    }),
    "core.setup.complete": ({ company, profile, gold, edition_profile, coa }) => {
      for (const row of coa ?? []) {
        if (store.accounts.some((a) => a.code === row.code)) continue;
        const parent = row.parent_code ? store.accounts.find((a) => a.code === row.parent_code) : undefined;
        store.accounts.push({
          id: `acc-${row.code}`,
          code: row.code,
          name: row.name,
          type: row.type,
          parent_id: parent?.id ?? null,
          is_group: row.is_group,
          active: true,
          balance: iqd(0n),
        });
      }
      store.accounts.sort((a, b) => a.code.localeCompare(b.code));
      store.editionProfile = edition_profile ?? (gold ? "gold" : "general");
      store.goldEnabled = store.editionProfile === "gold";
      store.settings.company =
        store.editionProfile === "inventory" && profile.calendar === "jalali" && !company.fiscal_year_start
          ? { ...company, fiscal_year_start: "03-21" }
          : company;
      store.settings.profile = profile;
      store.companyName = company.name;
      logAudit(store, "settings", "setup");
      return { ok: true };
    },
    "core.home.desk": () => {
      const t = today(store);
      const salesToday = postedSales(store, t, t);
      const cash = store.moneyAccounts.find((a) => a.kind === "cash");
      return {
        user_name: "سامان",
        business_date: t,
        open_documents: intStr("12"),
        sales_today: iqd(salesToday.reduce((s, i) => s + big(i.total), 0n)),
        sales_today_count: intStr(String(salesToday.length)),
        cash_on_hand: cash?.balance ?? iqd(0),
        receivables_due: iqd(store.parties.reduce((s, p) => s + (big(p.balance) > 0n ? big(p.balance) : 0n), 0n)),
        recent: documents(store).slice(0, 6),
        tasks: store.inbox.filter((i) => i.status === "open").slice(0, 4),
      };
    },
    "core.dashboard.get": () => {
      const now = store.now();
      const thisMonth = iso(monthStart(now));
      const prevMonth = iso(monthStart(now, -1));
      const sumSales = (from: string, to?: string) =>
        store.invoices
          .filter((i) => i.kind === "sale" && i.status === "posted" && i.date >= from && (!to || i.date < to))
          .reduce((s, i) => s + big(i.total), 0n);
      const revenue = sumSales(thisMonth);
      const prev = sumSales(prevMonth, thisMonth);
      const cogs = store.accounts.find((a) => a.code === "5100");
      const salesAll = store.accounts.find((a) => a.code === "4100");
      const marginBase = big(salesAll?.balance ?? iqd(0));
      const gp = marginBase - big(cogs?.balance ?? iqd(0));
      const marginPct = marginBase > 0n ? (gp * 1000n) / marginBase : 0n;
      const trend = Array.from({ length: 30 }, (_, n) => {
        const day = iso(addDays(now, n - 29));
        return { date: day, amount: iqd(sumSales(day, iso(addDays(now, n - 28)))) };
      });
      const byCat = new Map<string, bigint>();
      for (const inv of postedSales(store))
        for (const l of inv.lines) {
          const item = store.items.find((i) => i.id === l.item_id);
          const key = item?.category ?? "-";
          byCat.set(key, (byCat.get(key) ?? 0n) + big(l.total));
        }
      const byCust = new Map<string, bigint>();
      for (const inv of postedSales(store))
        byCust.set(inv.party_name, (byCust.get(inv.party_name) ?? 0n) + big(inv.total));
      const flow = runReport(store, "cash_flow", thisMonth, thisMonth).rows;
      const cashBank = store.moneyAccounts.reduce((s, a) => s + big(a.balance), 0n);
      return {
        revenue_month: iqd(revenue),
        revenue_prev_month: iqd(prev),
        gross_profit: iqd(gp),
        gross_margin_pct: decStr(`${marginPct / 10n}.${marginPct % 10n}`),
        cash_and_bank: iqd(cashBank),
        receivables: iqd(store.parties.reduce((s, p) => s + (big(p.balance) > 0n ? big(p.balance) : 0n), 0n)),
        payables: iqd(store.parties.reduce((s, p) => s + (big(p.balance) < 0n ? -big(p.balance) : 0n), 0n)),
        sales_trend: trend,
        by_category: [...byCat.entries()]
          .sort((a, b) => (b[1] > a[1] ? 1 : -1))
          .map(([label, v]) => ({ label, amount: iqd(v) })),
        top_customers: [...byCust.entries()]
          .sort((a, b) => (b[1] > a[1] ? 1 : -1))
          .slice(0, 6)
          .map(([name, v]) => ({ name, amount: iqd(v) })),
        cash_flow: flow.map((row) => ({
          month: isoDate(String(row.month)),
          inflow: row.inflow as Out<"core.dashboard.get">["revenue_month"],
          outflow: row.outflow as Out<"core.dashboard.get">["revenue_month"],
        })),
      };
    },
    "core.party.foreign_balances": () => [],
    "core.party.list": ({ kind, all, staff, role, born, sort }) => {
      const rows = store.parties.filter((p) => {
        if (born && !p.profile?.birth_date) return false;
        if (!all && !p.active) return false;
        if (role && !(p.roles ?? []).includes(role)) return false;
        if (!kind || kind === "all") return staff === true || (p.kind !== "employee" && p.kind !== "other");
        return p.kind === kind || (p.kind === "both" && kind !== "employee");
      });
      return sort === "newest" ? rows.reverse() : rows;
    },
    "core.party.search": ({ q, limit, kind, staff, role, all, ids }) => {
      const pool = store.parties.filter((p) => {
        if (!all && !p.active) return false;
        if (role && !(p.roles ?? []).includes(role)) return false;
        if (!kind || kind === "all") return staff === true || (p.kind !== "employee" && p.kind !== "other");
        return p.kind === kind || (p.kind === "both" && kind !== "employee");
      });
      const used = new Map<string, string>();
      const touch = (id: string | null, at: string) => {
        if (id && at > (used.get(id) ?? "")) used.set(id, at);
      };
      for (const i of store.invoices) if (i.status === "posted") touch(i.party_id, i.date);
      for (const d of store.payments) touch(d.party_id, d.date);
      const text = foldName(q ?? "");
      const words = text.split(" ").filter(Boolean);
      const hit = (p: (typeof pool)[number]) => {
        const hay = foldName(`${p.name ?? ""} ${p.code ?? ""} ${p.phone ?? ""}`);
        return words.every((w) => hay.includes(w));
      };
      const rank = (p: (typeof pool)[number]) =>
        text && (foldName(p.code ?? "") === text || foldName(p.phone ?? "") === text)
          ? 0
          : text && foldName(p.name ?? "").startsWith(text)
            ? 1
            : 2;
      const found = pool.filter(hit).sort((a, b) => {
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        const ua = used.get(a.id) ?? "";
        const ub = used.get(b.id) ?? "";
        if (ua !== ub) return ua < ub ? 1 : -1;
        return foldName(a.name).localeCompare(foldName(b.name)) || a.code.localeCompare(b.code);
      });
      const cap = Math.min(Math.max(limit ?? 20, 1), 50);
      const rows = found.slice(0, cap);
      for (const id of ids ?? []) {
        const extra = store.parties.find((p) => p.id === id);
        if (extra && !rows.some((r) => r.id === id)) rows.push(extra);
      }
      return {
        items: rows.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          kind: p.kind,
          phone: p.phone,
          roles: p.roles,
          active: p.active,
          balance: p.balance,
          last_used_at: used.get(p.id) ?? null,
        })),
        total_matches: found.length,
      };
    },
    "core.party.count": ({ kind, staff, role, all }) => ({
      total: store.parties.filter((p) => {
        if (!all && !p.active) return false;
        if (role && !(p.roles ?? []).includes(role)) return false;
        if (!kind || kind === "all") return staff === true || (p.kind !== "employee" && p.kind !== "other");
        return p.kind === kind || (p.kind === "both" && kind !== "employee");
      }).length,
    }),
    "core.party.photo": ({ id }) => ({ data_url: partyPhotos.get(partyBy(store, id).id) ?? null }),
    "core.party.set_photo": ({ id, photo }) => {
      const p = partyBy(store, id);
      if (photo) partyPhotos.set(p.id, `data:${photo.content_type};base64,${photo.data_base64}`);
      else partyPhotos.delete(p.id);
      p.has_photo = photo !== null;
      return { ok: true, has_photo: p.has_photo };
    },
    "core.party.rename_group": ({ from, to }) => {
      const rows = store.parties.filter((p) => p.group === from);
      for (const p of rows) p.group = to.trim();
      return { ok: true, count: rows.length };
    },
    "core.expense.list": ({ from, to }) =>
      expensesOf(store)
        .filter((e) => (!from || e.date >= from) && (!to || e.date <= to))
        .map((e) => ({
          ...omit(e, ["entry", "cash_id"]),
          status: store.journals.find((j) => j.id === e.entry)?.reversed ? ("reversed" as const) : e.status,
        })),
    "core.expense.save": (input) => {
      const cash = store.moneyAccounts.find((a) => a.id === input.account_id);
      if (!cash && !input.party_id) fail("money.account_required", "account_id");
      const amount = BigInt(input.amount_minor);
      if (amount <= 0n) fail("money.amount_positive", "amount");
      const chosen =
        store.accounts.find((a) => a.id === input.ledger_account_id) ??
        store.accounts.filter((a) => a.type === input.kind && !a.is_group).at(-1);
      const number = nextNumber(store, "journal", "J-");
      const id = `jr-${number}`;
      const date = input.date ?? today(store);
      const base = BigInt(input.base_minor ?? input.amount_minor);
      const unit = cash?.balance.unit ?? iqd(0n).unit;
      const signed = input.kind === "expense" ? -amount : amount;
      if (cash) addToMoneyAccount(store, cash.id, signed);
      store.journals.unshift({
        id,
        number,
        date,
        memo: input.reason,
        total: base,
        ...(cash ? { cash: [{ account_id: cash.id, minor: signed }] } : {}),
      });
      const rows = expensesOf(store);
      rows.unshift({
        id,
        entry: id,
        cash_id: cash?.id ?? "",
        number,
        date,
        kind: input.kind,
        reason: input.reason,
        note: input.note ?? "",
        account_name: chosen?.name ?? "",
        cash_name: cash?.name ?? "",
        amount: { unit, minor: input.amount_minor },
        base: iqd(base),
        status: "posted",
      });
      expenseLog.set(store, rows);
      logAudit(store, "post", number);
      return { id, number };
    },
    "core.party.transfer": (input) => {
      if (input.from_party_id === input.to_party_id) fail("validation", "to_party_id");
      const amount = BigInt(input.amount_minor);
      if (amount <= 0n) fail("money.amount_positive", "amount");
      const number = nextNumber(store, "journal", "J-");
      store.journals.unshift({ id: `jr-${number}`, number, date: input.date, memo: input.reason ?? "", total: amount });
      logAudit(store, "post", number);
      return { id: `jr-${number}`, number };
    },
    "core.list.list": () => [...listItems].sort((a, b) => a.name.localeCompare(b.name)),
    "core.list.save": ({ id, kind, name, note }) => {
      const next = { id: id ?? `list-${listItems.length + 1}-${Date.now()}`, kind, name, note: note ?? "" };
      const at = listItems.findIndex((x) => x.id === next.id);
      if (at < 0) listItems.push(next);
      else listItems[at] = next;
      return next;
    },
    "core.occasion.list": () => [...occasions].sort((a, b) => a.day.localeCompare(b.day)),
    "core.occasion.save": ({ id, name, day, yearly }) => {
      const next = { id: id ?? `occ-${occasions.length + 1}-${Date.now()}`, name, day, yearly };
      const at = occasions.findIndex((x) => x.id === next.id);
      if (at < 0) occasions.push(next);
      else occasions[at] = next;
      return next;
    },
    "core.occasion.delete": ({ id }) => {
      const at = occasions.findIndex((x) => x.id === id);
      if (at >= 0) occasions.splice(at, 1);
      return { ok: true };
    },
    "core.review.list": ({ scope }) => reviewMarks.filter((m) => m.scope === scope),
    "core.review.mark": ({ scope, ref, state, note }) => {
      const next = {
        id: `rv-${reviewMarks.length + 1}`,
        scope,
        ref,
        state,
        day: new Date().toISOString().slice(0, 10) as never,
        note: note ?? "",
      };
      reviewMarks.push(next);
      return next;
    },
    "core.notebook.list": () => [...notebook].sort((a, b) => b.day.localeCompare(a.day)),
    "core.notebook.save": ({ id, day, text, sms_number, sms_text }) => {
      const next = {
        id: id ?? `note-${notebook.length + 1}-${Date.now()}`,
        day,
        text,
        sms_number: sms_number ?? "",
        sms_text: sms_text ?? "",
      };
      const at = notebook.findIndex((x) => x.id === next.id);
      if (at < 0) notebook.push(next);
      else notebook[at] = next;
      return next;
    },
    "core.notebook.delete": ({ id }) => {
      const at = notebook.findIndex((x) => x.id === id);
      if (at >= 0) notebook.splice(at, 1);
      return { ok: true };
    },
    "core.list.delete": ({ id }) => {
      const at = listItems.findIndex((x) => x.id === id);
      if (at >= 0) listItems.splice(at, 1);
      return { ok: true };
    },
    "core.party.calls": ({ id }) =>
      [...(callLog.get(store) ?? [])]
        .filter((c) => c.party === id)
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((c) => ({ id: c.id, date: c.date, request: c.request, result: c.result })),
    "core.party.add_call": ({ id, date, request, result }) => {
      partyBy(store, id);
      if (!request.trim()) fail("validation", "request");
      const rows = callLog.get(store) ?? [];
      const call = { id: `call-${rows.length + 1}-${id}`, date, request: request.trim(), result: result.trim() };
      callLog.set(store, [...rows, { ...call, party: id }]);
      return call;
    },
    "core.pos.terminals": () => posTerminalList(store),
    "core.pos.terminal_save": (input) => {
      if (!input.code.trim()) fail("validation", "code");
      if (!input.label.trim()) fail("validation", "label");
      if (!input.terminal_id.trim()) fail("validation", "terminal_id");
      if (!input.cash_account_id) fail("validation", "cash_account_id");
      if (!["fake", "sadad", "behpardakht", "pec"].includes(input.adapter)) fail("validation", "adapter");
      const rows = posTerminalList(store);
      const row: Out<"core.pos.terminal_save"> = {
        id: input.id ?? `pos-${rows.length + 1}`,
        code: input.code.trim(),
        label: input.label.trim(),
        adapter: input.adapter,
        link: input.link ?? "none",
        host: input.host ?? "",
        port: Number(input.port ?? 0) || 0,
        serial_port: input.serial_port ?? "",
        terminal_id: input.terminal_id.trim(),
        cash_account_id: input.cash_account_id,
        active: input.active ?? true,
        note: input.note ?? "",
      };
      posTerminals.set(store, [...rows.filter((r) => r.id !== row.id), row]);
      return row;
    },
    "core.pos.charge": (input) => {
      const term = posTerminalList(store).find((r) => r.id === input.terminal_id);
      if (!term) fail("not_found", "terminal_id");
      if (!term.active) fail("validation", "terminal_id");
      if (!input.party_id) fail("validation", "party_id");
      const accUnit = accountUnit(store, term.cash_account_id, input.unit);
      const amount = BigInt(input.amount_minor);
      if (amount <= 0n) fail("validation", "amount_minor");
      const rows = posAttempts.get(store) ?? [];
      const n = rows.filter((r) => r.terminal_id === term.id).length + 1;
      const row: Out<"core.pos.charge"> = {
        id: `pat-${rows.length + 1}`,
        terminal_id: term.id,
        party_id: input.party_id,
        invoice_id: input.invoice_id ?? null,
        date: input.date ?? (new Date().toISOString().slice(0, 10) as IsoDate),
        amount: { ...iqd(amount), unit: accUnit },
        state: "pending",
        trace_no: String(n).padStart(6, "0"),
        rrn: "",
        masked_card: "",
        terminal_code: term.terminal_id,
        reason: "",
        payment_id: null,
      };
      posScenario.set(row.id, term.adapter === "fake" && input.scenario ? input.scenario : posScenarioFor(amount));
      posAttempts.set(store, [row, ...rows]);
      posLogAdd(store, row, "requested", "pending", "");
      return row;
    },
    "core.pos.poll": ({ id }) => {
      const cur = (posAttempts.get(store) ?? []).find((r) => r.id === id);
      if (!cur) fail("not_found", "id");
      if (cur.state !== "pending") return cur;
      const sc = posScenario.get(id) ?? "approve";
      if (sc === "hold") {
        posLogAdd(store, cur, "polled", "pending", "");
        return cur;
      }
      const digits = id.replace(/\D/g, "").padStart(4, "0");
      if (sc === "decline") return posFinish(store, cur, "declined", { reason: "fake decline: insufficient funds" });
      if (sc === "timeout") return posFinish(store, cur, "timeout", { reason: "the terminal did not answer in time" });
      if (sc === "cancel") return posFinish(store, cur, "cancelled", { reason: "cancelled" });
      const term = posTerminalList(store).find((r) => r.id === cur.terminal_id);
      const saved = handlers["core.money.save"]({
        kind: "receipt",
        party_id: cur.party_id ?? "",
        account_id: term?.cash_account_id ?? "",
        date: cur.date,
        amount_minor: cur.amount.minor,
        method: "card",
        reference: `480000${digits.padStart(6, "0")}`,
        invoice_id: cur.invoice_id,
      });
      return posFinish(store, cur, "approved", {
        rrn: `480000${digits.padStart(6, "0")}`,
        masked_card: `**** **** **** ${digits.slice(-4)}`,
        payment_id: saved.id,
      });
    },
    "core.pos.cancel": ({ id }) => {
      const cur = (posAttempts.get(store) ?? []).find((r) => r.id === id);
      if (!cur) fail("not_found", "id");
      if (cur.state !== "pending") return cur;
      return posFinish(store, cur, "cancelled", { reason: "cancelled" });
    },
    "core.pos.attempts": ({ state, terminal_id, date }) =>
      (posAttempts.get(store) ?? []).filter(
        (r) =>
          (!state || r.state === state) &&
          (!terminal_id || r.terminal_id === terminal_id) &&
          (!date || r.date === date),
      ),
    "core.pos.log": ({ attempt_id }) =>
      (posLog.get(store) ?? []).filter((r) => !attempt_id || r.attempt_id === attempt_id),
    "core.pos.settlement": ({ date, terminal_id, bank_total_minor }) => {
      const day = date ?? (new Date().toISOString().slice(0, 10) as IsoDate);
      const rows = (posAttempts.get(store) ?? []).filter(
        (r) => r.date === day && (!terminal_id || r.terminal_id === terminal_id),
      );
      let grand = 0n;
      const terminals = posTerminalList(store)
        .filter((tm) => rows.some((r) => r.terminal_id === tm.id))
        .map((tm) => {
          const mine = rows.filter((r) => r.terminal_id === tm.id);
          const ok = mine.filter((r) => r.state === "approved");
          const total = ok.reduce((a, r) => a + BigInt(r.amount.minor), 0n);
          grand += total;
          return {
            terminal_id: tm.id,
            label: tm.label,
            terminal_code: tm.terminal_id,
            approved_count: ok.length,
            approved_total: iqd(total),
            declined: mine.filter((r) => r.state === "declined").length,
            timeout: mine.filter((r) => r.state === "timeout").length,
            cancelled: mine.filter((r) => r.state === "cancelled").length,
            pending: mine.filter((r) => r.state === "pending").length,
            lines: ok,
          };
        });
      const bank = bank_total_minor?.trim() ? BigInt(bank_total_minor) : null;
      return {
        date: day,
        terminals,
        approved_total_minor: grand.toString(),
        bank_total_minor: bank === null ? null : bank.toString(),
        difference_minor: bank === null ? null : (bank - grand).toString(),
      };
    },
    "core.paylink.providers": ({ kind }) => (payProviders.get(store) ?? []).filter((p) => !kind || p.kind === kind),
    "core.paylink.provider_save": (input) => {
      if (!input.code.trim()) fail("validation", "code");
      if (!input.label.trim()) fail("validation", "label");
      if (!["manual", "mock", "pos_generic", "snappay", "digipay", "tara"].includes(input.adapter))
        fail("validation", "adapter");
      const rows = payProviders.get(store) ?? [];
      const row = {
        id: input.id ?? `pp-${rows.length + 1}`,
        code: input.code.trim(),
        label: input.label.trim(),
        kind: input.kind,
        adapter: input.adapter,
        cash_account_id: input.cash_account_id,
        device: input.device ?? "",
        fee_bp: Number(input.fee_bp ?? 0),
        active: input.active ?? true,
        note: input.note ?? "",
      };
      payProviders.set(store, [...rows.filter((r) => r.id !== row.id), row]);
      return row;
    },
    "core.paylink.start": ({ provider_id, amount_minor, unit, date, party_id, device, note }) => {
      const p = (payProviders.get(store) ?? []).find((r) => r.id === provider_id);
      if (!p) fail("validation", "provider_id");
      const accUnit = accountUnit(store, p.cash_account_id, unit);
      const amount = BigInt(amount_minor);
      if (amount <= 0n) fail("validation", "amount_minor");
      const mock = p.adapter === "mock";
      const declined = mock && amount % 1000n === 999n;
      const rows = payTxns.get(store) ?? [];
      const txn = {
        id: `ptx-${rows.length + 1}`,
        provider_id,
        kind: p.kind,
        party_id: party_id ?? null,
        date,
        amount: { ...iqd(amount), unit: accUnit },
        fee: { ...iqd((amount * BigInt(p.fee_bp)) / 10000n), unit: accUnit },
        state: mock ? (declined ? "declined" : "approved") : "pending",
        tracking_code: mock && !declined ? `MOCK-${amount}` : "",
        slip_ref: "",
        device: device ?? p.device,
        reason: declined ? "declined by the mock provider" : "",
        payment_id: null,
        note: note ?? "",
      } satisfies Out<"core.paylink.start">;
      payTxns.set(store, [txn, ...rows]);
      return txn;
    },
    "core.paylink.settle": ({ id, outcome, tracking_code, slip_ref, reason, post, party_id }) => {
      const rows = payTxns.get(store) ?? [];
      const cur = rows.find((r) => r.id === id);
      if (!cur) fail("not_found", "id");
      if (cur.state !== "pending") fail("validation", "id");
      if (outcome === "approved" && !tracking_code?.trim()) fail("validation", "tracking_code");
      const who = party_id ?? cur.party_id;
      if (outcome === "approved" && post && !who) fail("validation", "party_id");
      const next = {
        ...cur,
        state: outcome,
        tracking_code: outcome === "approved" ? (tracking_code ?? "").trim() : cur.tracking_code,
        slip_ref: outcome === "approved" ? (slip_ref ?? "") : cur.slip_ref,
        reason: outcome === "approved" ? cur.reason : (reason ?? ""),
        party_id: who ?? null,
        payment_id: outcome === "approved" && post ? `pay-${id}` : null,
      } satisfies Out<"core.paylink.settle">;
      payTxns.set(
        store,
        rows.map((r) => (r.id === id ? next : r)),
      );
      return next;
    },
    "core.paylink.list": ({ kind, state }) =>
      (payTxns.get(store) ?? []).filter((r) => (!kind || r.kind === kind) && (!state || r.state === state)),
    "core.club.rules": () => clubRule.get(store) ?? { enabled: false, earn_per: "0", levels: [] },
    "core.club.rules_save": ({ enabled, earn_per, redeem_per, notify, levels }) => {
      const per = Number.parseInt(earn_per, 10);
      if (!Number.isInteger(per) || per <= 0) fail("validation", "earn_per");
      const redeem = redeem_per ? Number.parseInt(redeem_per, 10) : 0;
      if (!Number.isInteger(redeem) || redeem < 0) fail("validation", "redeem_per");
      const sorted = levels
        .map((l) => ({ name: l.name.trim(), min_points: String(Number.parseInt(l.min_points, 10)) }))
        .sort((a, b) => Number(a.min_points) - Number(b.min_points));
      for (const [i, l] of sorted.entries()) {
        if (!l.name || !(Number(l.min_points) > 0)) fail("validation", "levels");
        if (sorted.findIndex((x) => x.name === l.name || x.min_points === l.min_points) !== i)
          fail("validation", "levels");
      }
      const next = {
        enabled,
        earn_per: String(per),
        redeem_per: String(redeem),
        notify: notify === true,
        levels: sorted,
      };
      clubRule.set(store, next);
      return next;
    },
    "core.club.status": ({ id }) => {
      partyBy(store, id);
      const mine = (clubLog.get(store) ?? []).filter((r) => r.party === id);
      const earned = mine.reduce((a, r) => a + earnedOf(r), 0);
      const rule = clubRule.get(store) ?? { enabled: false, earn_per: "0", levels: [] };
      const next = rule.levels.find((l) => Number(l.min_points) > earned);
      return {
        enabled: rule.enabled,
        balance: String(mine.reduce((a, r) => a + r.points, 0)),
        earned: String(earned),
        level: levelOf(rule, earned),
        next_level: next?.name ?? null,
        next_at: next?.min_points ?? null,
      };
    },
    "core.club.award": ({ id, amount_minor, date, note }) => {
      partyBy(store, id);
      const rule = clubRule.get(store);
      const points = rule?.enabled ? Math.floor(Number(amount_minor) / Number(rule.earn_per)) : 0;
      if (points > 0) {
        const rows = clubLog.get(store) ?? [];
        clubLog.set(store, [
          ...rows,
          {
            id: `pt-${rows.length + 1}-${id}`,
            party: id,
            date: date ?? (new Date().toISOString().slice(0, 10) as IsoDate),
            points,
            note: note ?? "",
            kind: "earn",
          },
        ]);
      }
      return { awarded: String(points) };
    },
    "core.club.members": () => {
      const rule = clubRule.get(store) ?? { enabled: false, earn_per: "0", levels: [] };
      const by = new Map<string, { bal: number; earned: number }>();
      for (const r of clubLog.get(store) ?? []) {
        const e = by.get(r.party) ?? { bal: 0, earned: 0 };
        e.bal += r.points;
        e.earned += earnedOf(r);
        by.set(r.party, e);
      }
      return [...by.entries()]
        .map(([id, e]) => ({ id, balance: String(e.bal), level: levelOf(rule, e.earned) }))
        .sort((a, b) => Number(b.balance) - Number(a.balance));
    },
    "core.club.points": ({ id }) => clubView(clubLog.get(store) ?? [], id),
    "core.club.add_points": ({ id, points, date, note }) => {
      partyBy(store, id);
      const n = Number.parseInt(points, 10);
      const rows = clubLog.get(store) ?? [];
      if (!Number.isInteger(n) || n === 0) fail("validation", "points");
      const have = rows.filter((r) => r.party === id).reduce((a, r) => a + r.points, 0);
      if (have + n < 0) fail("validation", "points");
      const next = [
        ...rows,
        { id: `pt-${rows.length + 1}-${id}`, party: id, date, points: n, note: note.trim(), kind: "adjust" as const },
      ];
      clubLog.set(store, next);
      return clubView(next, id);
    },
    "core.party.delete_call": ({ id }) => {
      callLog.set(
        store,
        (callLog.get(store) ?? []).filter((c) => c.id !== id),
      );
      return { ok: true };
    },
    "core.party.set_card": ({ id, card_id }) => {
      const p = partyBy(store, id);
      p.card_id = card_id.trim().toUpperCase();
      return { ok: true, card_id: p.card_id };
    },
    "core.einvoice.settings": () => ({ available: store.settings.profile.preset === "iran", ...einvoice }),
    "core.einvoice.set_settings": ({ memory_id, economic_code, test_mode, private_key_ref, certificate_ref }) => {
      einvoice.memory_id = memory_id.toUpperCase();
      einvoice.economic_code = economic_code;
      if (test_mode !== undefined) einvoice.test_mode = test_mode;
      if (private_key_ref !== undefined) einvoice.private_key_ref = private_key_ref;
      if (certificate_ref !== undefined) einvoice.certificate_ref = certificate_ref;
      return { ok: true };
    },
    "core.einvoice.send": ({ id, invoice_id }) => {
      let row = id ? einvoices.find((e) => e.id === id) : undefined;
      if (!row && invoice_id)
        row = einvoices.find((e) => e.invoice_id === invoice_id && e.status === "queued") ?? queueRow(invoice_id);
      if (!row || row.status !== "queued") fail("einvoice.status");
      return sendRow(row);
    },
    "core.einvoice.inquire": ({ id }) => {
      const row = einvoices.find((e) => e.id === id);
      if (!row || row.status !== "sent") fail("einvoice.status");
      return answer(row, buyerOf(row.invoice_id).includes("FAKE-INQFAIL") ? "unknown" : "accepted");
    },
    "core.einvoice.retry": ({ id }) => {
      const row = einvoices.find((e) => e.id === id);
      if (!row) fail("einvoice.status");
      if (row.status === "rejected") return sendRow(queueRow(row.invoice_id));
      const log = einvoiceEvents.get(id) ?? [];
      if (row.status === "sent" && log[log.length - 1]?.event === "error") {
        row.status = "queued";
        return sendRow(row);
      }
      // unknown: ask the portal first; never resubmit while it may already hold the invoice
      if (row.status === "sent" && log[log.length - 1]?.event === "unknown") {
        return answer(row, buyerOf(row.invoice_id).includes("FAKE-INQFAIL") ? "unknown" : "accepted");
      }
      fail("einvoice.status");
    },
    "core.einvoice.correct": ({ id, ins }) => {
      if (!einvoice.test_mode) fail("einvoice.live_unavailable", "test_mode");
      const target = einvoices.find((e) => e.id === id);
      if (!target || target.status !== "accepted" || !(target.kind === "original" || target.kind === "correction"))
        fail("einvoice.correct_source");
      const kind = ins === 2 ? "correction" : ins === 3 ? "cancellation" : "return";
      const busy = einvoices.some(
        (e) =>
          e.invoice_id === target.invoice_id &&
          e.id !== target.id &&
          (((e.kind === "cancellation" || e.kind === "return") &&
            e.status !== "rejected" &&
            e.status !== "cancelled") ||
            (e.kind === "correction" &&
              (e.status === "queued" ||
                e.status === "sent" ||
                (e.status === "accepted" && e.ref_tax_id === target.tax_id)))),
      );
      if (busy) fail("einvoice.correct_open");
      const row = queueRow(target.invoice_id);
      row.kind = kind;
      row.ref_tax_id = target.tax_id;
      return sendRow(row);
    },
    "core.einvoice.events": ({ id }) => ({ events: einvoiceEvents.get(id) ?? [] }),
    "core.einvoice.list": () => ({
      rows: einvoices.map((e) => ({ ...e })),
      waiting: store.invoices
        .filter((i) => i.kind === "sale" && i.status === "posted" && !open(i.id))
        .map((i) => ({
          invoice_id: i.id,
          invoice_number: i.number,
          date: i.date,
          total: i.total,
          kind: "original" as const,
        })),
    }),
    "core.einvoice.queue": ({ invoice_id }) => queueRow(invoice_id),
    "core.einvoice.set_status": ({ id, status }) => {
      const row = einvoices.find((e) => e.id === id);
      if (row) {
        row.status = status;
        logEvent(row.id, status);
      }
      return { ok: true };
    },
    "core.einvoice.payload": ({ id }) => {
      const row = einvoices.find((e) => e.id === id);
      return { file_name: `moadian-${row?.tax_id}.json`, data: { header: { taxid: row?.tax_id }, body: [] } };
    },
    "core.sms.list": () => messages,
    "core.sms.queue": ({ party_id, body }) => {
      const p = partyBy(store, party_id);
      const msg: Out<"core.sms.list">[number] = {
        id: `sms-${messages.length + 1}`,
        party_id: p.id,
        party_name: p.name,
        phone: p.phone,
        body,
        status: "queued",
        created_on: p.created_on,
        sent_on: "",
      };
      messages.unshift(msg);
      return msg;
    },
    "core.sms.set_status": ({ id, status }) => {
      const msg = messages.find((m) => m.id === id);
      if (msg) msg.status = status;
      return { ok: true };
    },
    "core.sms.template": ({ kind }) => ({ body: templates[kind ?? "balance"] ?? "" }),
    "core.sms.set_template": ({ kind, body }) => {
      templates[kind ?? "balance"] = body;
      return { ok: true };
    },
    "core.party.value_dates": ({ as_of, id }) => {
      const next = new Date(Date.parse(as_of) + 86_400_000).toISOString().slice(0, 10);
      const rows = store.parties
        .filter((p) => !id || p.id === id)
        .map((p) => {
          let tomorrow = 0n;
          let later = 0n;
          for (const i of store.invoices.filter((x) => x.party_id === p.id && x.status === "posted"))
            for (const l of i.lines) {
              const day = l.settle_date ?? i.due_date;
              if (day === next) tomorrow += owedSign(i.kind) * big(l.total);
              else if (day > next) later += owedSign(i.kind) * big(l.total);
            }
          const total = big(p.balance);
          return { p, due: total - tomorrow - later, tomorrow, later, total };
        })
        .filter((r) => r.due || r.tomorrow || r.later);
      const sum = (pick: (r: (typeof rows)[number]) => bigint) => iqd(rows.reduce((s, r) => s + pick(r), 0n));
      return {
        as_of,
        rows: rows.map((r) => ({
          party_id: r.p.id,
          name: r.p.name,
          due: iqd(r.due),
          tomorrow: iqd(r.tomorrow),
          later: iqd(r.later),
          total: iqd(r.total),
        })),
        due: sum((r) => r.due),
        tomorrow: sum((r) => r.tomorrow),
        later: sum((r) => r.later),
      };
    },
    "core.party.statement": ({ id, unit }) => {
      const party = partyBy(store, id);
      const asked = (unit ?? "").trim().toUpperCase();
      // The mock ledger holds the base currency only: another unit has no movements.
      if (asked && asked !== party.balance.unit) {
        const none = { ...iqd(0), unit: asked };
        return {
          party: { ...party, balance: none },
          unit: asked,
          balances: [party.balance],
          opening: none,
          lines: [],
          total_debit: none,
          total_credit: none,
        };
      }
      type Row = {
        date: string;
        doc_no: string;
        doc_type: DocumentRow["type"];
        doc_id: string;
        dr: bigint;
        cr: bigint;
      };
      const rows: Row[] = [];
      for (const i of store.invoices.filter((x) => x.party_id === id && x.status === "posted"))
        rows.push({
          date: i.date,
          doc_no: i.number,
          doc_type: i.kind.startsWith("sale") ? "sale" : "purchase",
          doc_id: i.id,
          dr: owedSign(i.kind) > 0n ? big(i.total) : 0n,
          cr: owedSign(i.kind) < 0n ? big(i.total) : 0n,
        });
      for (const p of store.payments.filter((x) => x.party_id === id && x.status === "posted"))
        rows.push({
          date: p.date,
          doc_no: p.number,
          doc_type: p.kind,
          doc_id: p.id,
          dr: p.kind === "payment" ? big(p.amount) : 0n,
          cr: p.kind === "receipt" ? big(p.amount) : 0n,
        });
      rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.doc_no.localeCompare(b.doc_no)));
      const movement = rows.reduce((s, x) => s + x.dr - x.cr, 0n);
      let running = big(party.balance) - movement;
      const opening = running;
      const lines = rows.map((x) => {
        running += x.dr - x.cr;
        return {
          date: isoDate(x.date),
          doc_no: x.doc_no,
          doc_type: x.doc_type,
          doc_id: x.doc_id,
          debit: iqd(x.dr),
          credit: iqd(x.cr),
          balance: iqd(running),
        };
      });
      return {
        party,
        unit: party.balance.unit,
        balances: [party.balance],
        opening: iqd(opening),
        lines,
        total_debit: iqd(rows.reduce((s, x) => s + x.dr, 0n)),
        total_credit: iqd(rows.reduce((s, x) => s + x.cr, 0n)),
      };
    },
    "core.party.create": (input) => {
      if (!input.name.trim()) fail("party.name_required", "name");
      if (store.parties.some((p) => p.name === input.name.trim())) fail("party.name_taken", "name");
      const party: Party = {
        id: `p-${store.parties.length + 1}`,
        code: `${input.kind === "supplier" ? "S" : input.kind === "employee" ? "E" : input.kind === "other" ? "O" : "C"}-${String(store.parties.length + 101).padStart(4, "0")}`,
        name: input.name.trim(),
        kind: input.kind,
        phone: input.phone,
        city: input.city,
        balance: iqd(0),
        credit_limit: input.credit_limit_minor ? iqd(input.credit_limit_minor) : null,
        tax_id: input.tax_id,
        address: input.address,
        notes: input.notes,
        phone2: input.phone2 ?? "",
        phone3: input.phone3 ?? "",
        phone4: input.phone4 ?? "",
        group: input.group ?? "",
        roles: input.roles ?? [],
        active: true,
        created_on: today(store),
        profile: filledProfile(input.profile),
      };
      store.parties.unshift(party);
      logAudit(store, "create", party.code);
      return party;
    },
    "core.party.update": (input) => {
      const p = partyBy(store, input.id);
      const name = input.name.trim();
      if (!name) fail("party.name_required", "name");
      if (store.parties.some((x) => x.id !== p.id && x.name === name)) fail("party.name_taken", "name");
      if (input.active === false && BigInt(p.balance.minor) !== 0n) fail("party.has_balance", "active");
      const before = { ...p };
      Object.assign(p, {
        name,
        kind: input.kind,
        phone: input.phone,
        phone2: input.phone2 ?? "",
        phone3: input.phone3 ?? "",
        phone4: input.phone4 ?? "",
        group: input.group ?? "",
        roles: input.roles ?? [],
        city: input.city,
        credit_limit: input.credit_limit_minor ? iqd(input.credit_limit_minor) : null,
        tax_id: input.tax_id,
        address: input.address,
        notes: input.notes,
        active: input.active ?? p.active,
        ...(input.profile ? { profile: filledProfile(input.profile) } : {}),
      });
      logAudit(store, "update", p.code, changesOf(before, { ...p }));
      return p;
    },
    "core.party.delete": ({ id }) => {
      const p = partyBy(store, id);
      if (BigInt(p.balance.minor) !== 0n || store.invoices.some((i) => i.party_id === id)) fail("party.in_use", "id");
      store.parties.splice(store.parties.indexOf(p), 1);
      logAudit(store, "update", p.code);
      return { ok: true };
    },
    "core.item.list": () => store.items,
    "core.item.create": (input) => {
      if (!input.name.trim()) fail("item.name_required", "name");
      if (store.items.some((i) => i.code === input.code)) fail("item.code_taken", "code");
      if (input.barcode && store.items.some((i) => i.barcode === input.barcode)) fail("item.barcode_taken", "barcode");
      const item = {
        id: `i-${store.items.length + 1}`,
        code: input.code || `IT-${String(store.items.length + 1).padStart(3, "0")}`,
        name: input.name.trim(),
        category: input.category,
        unit: input.unit,
        price: { unit: input.price_unit || "IQD", minor: input.price_minor },
        ...costInBase(store, input),
        on_hand: decStr("0"),
        reorder_level: input.reorder_level,
        barcode: input.barcode,
        active: true,
        ...itemExtras(input),
      };
      store.items.unshift(item);
      openItem(store, item, input);
      logAudit(store, "create", item.code);
      return item;
    },
    "core.item.update": (input) => {
      const item = store.items.find((i) => i.id === input.id);
      if (!item) return fail("validation", "id");
      if (!input.name.trim()) fail("item.name_required", "name");
      if (store.items.some((i) => i.id !== item.id && i.code === input.code)) fail("item.code_taken", "code");
      if (input.barcode && store.items.some((i) => i.id !== item.id && i.barcode === input.barcode))
        fail("item.barcode_taken", "barcode");
      if (input.unit !== item.unit && store.moves.some((m) => m.item_id === item.id)) fail("item.unit_locked", "unit");
      const before = { ...item };
      Object.assign(item, {
        code: input.code,
        name: input.name.trim(),
        category: input.category,
        unit: input.unit,
        price: {
          unit: input.price_unit === undefined ? item.price.unit : input.price_unit || "IQD",
          minor: input.price_minor,
        },
        reorder_level: input.reorder_level,
        barcode: input.barcode,
        active: input.active ?? item.active,
        ...itemExtras(input, item),
      });
      if (input.buy_price_minor && (item.service || item.tracked === false))
        item.cost = { unit: "IQD", minor: input.buy_price_minor };
      logAudit(store, "update", item.code, changesOf(before, { ...item }));
      return item;
    },
    "core.invoice.list": ({ kind }) => store.invoices.filter((i) => i.kind === kind).map(summaryOf),
    "core.invoice.get": ({ id }) => {
      const inv = store.invoices.find((i) => i.id === id);
      if (!inv) throw new MockFailure(errorEnvelope("invoice.not_found", "not_found", { params: { id } }));
      const origin = store.invoices.find((i) => i.id === inv.return_of?.id);
      const final = inv.status === "posted" && !inv.kind.endsWith("_return");
      const party = store.parties.find((p) => p.id === inv.party_id);
      // the mock keeps today's balance only: take this invoice out of it again
      const open = BigInt(inv.total.minor) - BigInt(inv.paid.minor);
      const effect = inv.kind === "sale" || inv.kind === "purchase_return" ? open : -open;
      const before = party ? BigInt(party.balance.minor) - (inv.status === "posted" ? effect : 0n) : 0n;
      return {
        ...inv,
        payments: inv.payments.map((p) => {
          const c = store.cheques.find((x) => x.id === p.cheque?.id);
          const box = store.payments.find((x) => x.id === p.id)?.account_id;
          return {
            ...p,
            account_name: store.moneyAccounts.find((a) => a.id === box)?.name ?? "",
            ...(c && { cheque: { id: c.id, status: c.status, direction: c.direction } }),
          };
        }),
        moves: store.moves
          .filter((m) => m.doc_no === inv.number)
          .map((m) => ({
            id: m.id,
            number: m.doc_no,
            date: m.date,
            item_name: m.item_name,
            warehouse_name: m.warehouse_name ?? "",
            direction: m.qty.startsWith("-") ? ("out" as const) : ("in" as const),
            qty: decStr(m.qty.replace("-", "")),
          })),
        buyer: party
          ? {
              phone: party.phone ?? "",
              address: party.address ?? "",
              city: party.city ?? "",
              previous: inv.status === "void" ? null : { unit: party.balance.unit, minor: intStr(String(before)) },
            }
          : null,
        lines: inv.lines.map((l, n) => ({
          ...l,
          ...(final ? { returnable_qty: leftByLine(store, inv)[n] } : {}),
          item_code: store.items.find((i) => i.id === l.item_id)?.code ?? "",
          unit_label: store.items.find((i) => i.id === l.item_id)?.unit_label,
          seq: l.seq ?? n + 1,
          has_photo: linePhotos.has(`${id}:${l.seq ?? n + 1}`),
        })),
        return_of: origin ? { id: origin.id, number: origin.number } : null,
        returns: returnsOf(store, id).map(summaryOf),
        ...saleProfit(store, inv, returnsOf(store, id)),
        returnable: final ? returnable(store, inv) : [],
      };
    },
    ...attach,
    "core.invoice.line_photo": ({ id, seq }) => ({ data_url: linePhotos.get(`${id}:${seq}`) ?? null }),
    "core.invoice.set_line_photo": ({ id, seq, photo }) => {
      const inv = store.invoices.find((i) => i.id === id);
      if (!inv || seq < 1 || seq > inv.lines.length) fail("invoice.not_found");
      if (photo) linePhotos.set(`${id}:${seq}`, `data:${photo.content_type};base64,${photo.data_base64}`);
      else linePhotos.delete(`${id}:${seq}`);
      return { ok: true, has_photo: photo !== null };
    },
    "core.invoice.save": (draft) => {
      const party = partyBy(store, draft.party_id);
      if (draft.lines.length === 0) fail("invoice.lines_required", "lines");
      const lines = priceLines(store, asBought(store, draft));
      const subtotal = lines.reduce((s, l) => s + big(l.total) + big(l.discount), 0n);
      const clubRows = clubLog.get(store) ?? [];
      const redeemPts = draft.club_redeem_points ? BigInt(Number.parseInt(draft.club_redeem_points, 10) || 0) : 0n;
      const rule = clubRule.get(store);
      let club = 0n;
      if (redeemPts !== 0n) {
        const have = clubRows.filter((r) => r.party === party.id).reduce((a, r) => a + r.points, 0);
        if (draft.kind !== "sale" || !draft.post || !rule?.enabled || Number(rule.redeem_per ?? 0) <= 0)
          fail("party.club_off", "club_redeem_points");
        if (redeemPts < 0n || redeemPts > BigInt(have)) fail("party.club_points_short", "club_redeem_points");
        club = redeemPts * BigInt(rule.redeem_per ?? "0");
        if (club > lines.reduce((s, l) => s + big(l.total), 0n)) fail("validation", "club_redeem_points");
      } else if (draft.replaces && draft.kind === "sale" && draft.post) {
        const old = store.invoices.find((i) => i.id === draft.replaces && i.party_id === party.id);
        const kept = big(old?.club_discount ?? iqd(0n));
        const net = lines.reduce((s, l) => s + big(l.total), 0n);
        club = kept < net ? kept : net;
      }
      const discount = lines.reduce((s, l) => s + big(l.discount), 0n) + club;
      const rate = draft.tax_exempt ? "0" : store.settings.profile.tax_rate_pct;
      const tax =
        club === 0n
          ? lines.reduce(
              (s, l) => s + BigInt(vatOf(String(big(l.total)), draft.tax_exempt ? "0" : (l.tax_rate ?? rate))),
              0n,
            )
          : BigInt(vatOf(String(lines.reduce((s, l) => s + big(l.total), 0n) - club), rate));
      // a cash buyer cannot carry a balance, whatever limit is typed
      const limit = party.profile?.category === "cash_buyer" ? iqd(0n) : party.credit_limit;
      if (
        draft.post &&
        draft.kind === "sale" &&
        limit &&
        !draft.over_limit_ok &&
        big(party.balance) + subtotal - discount + tax > big(limit)
      )
        fail("party.credit_limit_exceeded", "party_id");
      const extra = BigInt(draft.extra_minor || "0");
      if (extra > 0n && draft.kind !== "purchase") fail("validation", "extra_minor");
      const onBill = draft.extra_account_id ? 0n : extra;
      const origin = draft.return_of ? store.invoices.find((i) => i.id === draft.return_of) : undefined;
      if (draft.return_of) {
        if (origin?.status !== "posted" || `${origin.kind}_return` !== draft.kind)
          fail("invoice.return.original", "return_of");
        if (origin.party_id !== party.id) fail("invoice.return.party", "party_id");
        const days = Number(party.profile?.return_days ?? Number.NaN);
        const passed = (Date.parse(draft.date) - Date.parse(origin.date)) / 86_400_000;
        if (draft.kind === "sale_return" && passed > days) fail("invoice.return.period", "return_of");
        const left = new Map(returnable(store, origin).map((r) => [r.item_id, Number(r.qty)]));
        const byLine = leftByLine(store, origin);
        draft.lines.forEach((l, n) => {
          const named = origin.lines.findIndex((o, k) => (o.seq ?? k + 1) === l.return_seq);
          if (l.return_seq && Number(l.qty) > Number(byLine[named] ?? 0)) fail("invoice.return.qty", `lines.${n}.qty`);
          const rest = (left.get(l.item_id) ?? 0) - Number(l.qty);
          if (rest < 0) fail("invoice.return.qty", `lines.${n}.qty`);
          left.set(l.item_id, rest);
        });
      }
      const prefix = { sale: "S-", purchase: "P-", sale_return: "SR-", purchase_return: "PR-" }[draft.kind];
      const number = nextNumber(store, draft.kind, prefix);
      const start = Number(party.profile?.doc_start ?? 0);
      const issued = store.invoices.filter((i) => i.party_id === party.id && i.party_no).length;
      const inv: Invoice = {
        ...(start ? { party_no: String(start + issued) } : {}),
        id: `inv-${draft.kind}-${number}`,
        number,
        kind: draft.kind,
        date: draft.date,
        due_date: draft.due_date,
        delivery_pending: draft.delivery_pending === true,
        party_id: party.id,
        party_name: party.name,
        total: iqd(subtotal - discount + tax + onBill),
        ...(extra > 0n
          ? {
              extra: {
                base_minor: intStr(String(extra)),
                doc_minor: null,
                account_id: draft.extra_account_id ?? null,
              },
            }
          : {}),
        paid: iqd(0),
        status: draft.post ? "posted" : "draft",
        pay_status: "unpaid",
        lines,
        subtotal: iqd(subtotal),
        discount: iqd(discount),
        ...(club > 0n ? { club_discount: iqd(club) } : {}),
        tax: iqd(tax),
        notes: draft.notes,
        payments: [],
        return_of: origin ? { id: origin.id, number: origin.number } : null,
      };
      const docCode = draft.doc_unit?.trim().toUpperCase() ?? "";
      if (docCode && docCode !== baseCode()) {
        if (!(docCode in MOCK_SCALE)) fail("validation", "doc_unit");
        let docRate = draft.rate?.trim() ?? "";
        let src = draft.rate_source || "manual";
        let at = draft.rate_at ?? "";
        if (!docRate && draft.live_rate) {
          docRate = mockFakeRate(baseCode(), docCode) ?? "";
          src = draft.rate_source || "er_api";
          at = mockStamp();
        }
        if (!docRate) {
          const row = store.settings.rates.find((r) => r.code === docCode);
          docRate = row?.rate ?? "";
          src = "table";
          at = row?.at ?? "";
        }
        if (!docRate) fail("money.rate_missing", "rate");
        if (!(Number(docRate) > 0)) fail("money.rate_positive", "rate");
        inv.doc_unit = docCode;
        inv.rate = docRate;
        inv.rate_source = src;
        inv.rate_at = at;
        inv.doc_total = {
          unit: docCode,
          minor: intStr(mockToDoc(big(inv.total), docCode, docRate, baseCode()).toString()),
        };
      }
      if (draft.post) party.balance = iqd(big(party.balance) + owedSign(draft.kind) * big(inv.total));
      store.invoices.unshift(inv);
      logAudit(store, draft.post ? "post" : "create", number);
      if (draft.post && draft.kind === "sale" && party.id) {
        const today = draft.date;
        const add = (points: number, kind: "earn" | "redeem") =>
          clubRows.push({
            id: `pt-${clubRows.length + 1}-${party.id}`,
            party: party.id,
            date: today,
            points,
            note: "",
            kind,
            source: `invoice:${inv.id}`,
          });
        if (club > 0n) {
          add(-Number(redeemPts), "redeem");
          const taken = clubTaken.get(store) ?? new Map<string, bigint>();
          taken.set(inv.id, club);
          clubTaken.set(store, taken);
        }
        if (rule?.enabled) {
          const pts = Math.floor(Number(subtotal - discount + tax) / Number(rule.earn_per));
          if (pts > 0) add(pts, "earn");
        }
        clubLog.set(store, clubRows);
      }
      return { id: inv.id, number };
    },
    "core.invoice.void": ({ id }) => {
      const inv = store.invoices.find((i) => i.id === id);
      if (!inv) fail("invoice.not_found");
      if (inv.status === "posted") {
        if (returnsOf(store, id).length > 0) fail("bad_transition");
        const party = store.parties.find((p) => p.id === inv.party_id);
        if (party) party.balance = iqd(big(party.balance) - owedSign(inv.kind) * (big(inv.total) - big(inv.paid)));
      }
      if (inv.status === "posted" && inv.kind === "sale") {
        const rows = clubLog.get(store) ?? [];
        const src = `invoice:${inv.id}`;
        const net = rows.filter((r) => r.source === src).reduce((a, r) => a + r.points, 0);
        if (net !== 0) {
          rows.push({
            id: `pt-${rows.length + 1}-${inv.party_id}`,
            party: inv.party_id,
            date: new Date().toISOString().slice(0, 10) as IsoDate,
            points: -net,
            note: "",
            kind: "reverse",
            source: `undo:${src}`,
          });
          clubLog.set(store, rows);
        }
      }
      inv.status = "void";
      logAudit(store, "void", inv.number);
      return { id: inv.id, number: inv.number };
    },
    "core.invoice.deliver": ({ id, date }) => {
      const inv = store.invoices.find((i) => i.id === id);
      if (!inv) fail("invoice.not_found");
      if (inv.status === "void" || !inv.delivery_pending) fail("bad_transition");
      inv.delivery_pending = false;
      inv.delivered_date = date ?? new Date().toISOString().slice(0, 10);
      return { id: inv.id, number: inv.number };
    },
    "core.invoice.describe": ({ id, notes }) => {
      const inv = store.invoices.find((i) => i.id === id);
      if (!inv) fail("invoice.not_found");
      inv.notes = notes.trim();
      return { ok: true };
    },
    "core.invoice.set_receiver": ({ id, name }) => {
      const inv = store.invoices.find((i) => i.id === id);
      if (!inv) fail("invoice.not_found");
      inv.receiver_name = name.trim() || null;
      return { id: inv.id, number: inv.number };
    },
    "core.invoice.convert": ({ id, party_id, date, due_date, rate: dayRate }) => {
      const inv = store.invoices.find((i) => i.id === id);
      if (!inv) fail("invoice.not_found");
      if (inv.status === "draft") {
        const named = party_id ? store.parties.find((p) => p.id === party_id) : undefined;
        if (named) Object.assign(inv, { party_id: named.id, party_name: named.name });
        if (date) Object.assign(inv, { date, due_date: inv.due_date < date ? date : inv.due_date });
        if (due_date) inv.due_date = due_date;
        if (dayRate && inv.rate) inv.rate = dayRate;
      }
      const party = store.parties.find((p) => p.id === inv.party_id);
      const move = (sign: bigint) => {
        if (party) party.balance = iqd(big(party.balance) + sign * owedSign(inv.kind) * big(inv.total));
      };
      const clubRows = clubLog.get(store) ?? [];
      const source = `invoice:${inv.id}`;
      if (inv.status === "draft") {
        inv.status = "posted";
        move(1n);
        const rule = clubRule.get(store);
        if (inv.kind === "sale" && party && rule?.enabled && Number(rule.earn_per) > 0) {
          const pts = Math.floor(Number(big(inv.total)) / Number(rule.earn_per));
          if (pts > 0 && !clubRows.some((r) => r.source === source && r.kind === "earn")) {
            clubRows.push({
              id: `pt-${clubRows.length + 1}-${party.id}`,
              party: party.id,
              date: inv.date,
              points: pts,
              note: "",
              kind: "earn",
              source,
            });
            clubLog.set(store, clubRows);
          }
        }
        logAudit(store, "post", inv.number);
        return { id: inv.id, number: inv.number };
      }
      if (inv.status !== "posted" || big(inv.paid) > 0n || returnsOf(store, id).length > 0) fail("bad_transition");
      inv.status = "void";
      move(-1n);
      // Void reverses the club rows of this sale (earn and redeem), append-only, like the server.
      const club = clubTaken.get(store)?.get(inv.id) ?? 0n;
      if (party && inv.kind === "sale") {
        for (const r of clubRows.filter((x) => x.source === source)) {
          clubRows.push({
            id: `pt-${clubRows.length + 1}-${party.id}`,
            party: party.id,
            date: inv.date,
            points: -r.points,
            note: "",
            kind: "reverse",
            source: `${source}:rev:${r.id}`,
          });
        }
        clubLog.set(store, clubRows);
      }
      const number = nextNumber(store, inv.kind, inv.kind === "sale" ? "S-" : "P-");
      // The copy starts from the pre-club discount; the refunded points can be spent again on re-post.
      const discount = big(inv.discount) - club;
      const rate = store.settings.profile.tax_rate_pct;
      const tax = club === 0n ? big(inv.tax) : BigInt(vatOf(String(big(inv.subtotal) - discount), rate));
      const copy: Invoice = {
        ...inv,
        id: `inv-${inv.kind}-${number}`,
        number,
        status: "draft",
        discount: iqd(discount),
        tax: iqd(tax),
        total: iqd(big(inv.subtotal) - discount + tax),
      };
      store.invoices.unshift(copy);
      logAudit(store, "create", number);
      return { id: copy.id, number };
    },
    "core.money.accounts": ({ all }) =>
      store.moneyAccounts.map((a, n) => accountRow(store, a, n)).filter((a) => all || a.active !== false),
    "core.money.account_delete": ({ id }) => {
      const at = store.moneyAccounts.findIndex((a) => a.id === id);
      const found = store.moneyAccounts[at];
      if (!found) fail("validation", "id");
      if (at === 0) fail("account.builtin", "id");
      if (BigInt(found.balance.minor) !== 0n || store.payments.some((p) => p.account_id === id))
        fail("account.used", "id");
      store.moneyAccounts.splice(at, 1);
      logAudit(store, "update", found.name);
      return { ok: true };
    },
    "core.money.account_save": (input) => {
      if (!input.name.trim()) fail("account.name_required", "name");
      const code = input.code?.trim();
      if (code && store.moneyAccounts.some((a, n) => a.id !== input.id && accountRow(store, a, n).code === code))
        fail("account.code_taken", "code");
      const labels = {
        ...(code ? { code } : {}),
        ...(input.class ? { class: input.class } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
      };
      // the books stay append-only: a new balance is one more entry for the difference
      const setBalance = (account: Store["moneyAccounts"][number]) => {
        if (input.balance === undefined) return;
        const minor = BigInt(input.balance) - big(account.balance);
        if (minor === 0n) return;
        addToMoneyAccount(store, account.id, minor);
        const number = nextNumber(store, "journal", "J-");
        const total = minor < 0n ? -minor : minor;
        const opening = [{ account_id: account.id, minor }];
        store.journals.unshift({ id: `jr-${number}`, number, date: today(store), memo: account.name, total, opening });
      };
      if (input.id) {
        const found = store.moneyAccounts.find((a) => a.id === input.id);
        if (!found) fail("validation", "id");
        if (!input.active && BigInt(found.balance.minor) !== 0n) fail("account.has_balance", "active");
        Object.assign(found, {
          ...labels,
          name: input.name,
          account_no: input.account_no,
          branch: input.branch ?? "",
          active: input.active,
          ...(input.bank !== undefined ? { bank: input.bank } : {}),
          ...(input.open_date !== undefined ? { open_date: input.open_date } : {}),
          ...(input.hide_in_vouchers !== undefined ? { hide_in_vouchers: input.hide_in_vouchers } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        });
        setBalance(found);
        logAudit(store, "update", found.name);
        return { id: found.id };
      }
      const id = `acc-new-${store.moneyAccounts.length + 1}`;
      const unit = store.currencies.find((c) => c.id === input.unit_id)?.code ?? "IQD";
      store.moneyAccounts.push({
        ...labels,
        id,
        name: input.name,
        kind: input.kind,
        account_no: input.account_no,
        branch: input.branch ?? "",
        bank: input.bank ?? "",
        open_date: input.open_date ?? "",
        hide_in_vouchers: input.hide_in_vouchers ?? false,
        description: input.description ?? "",
        balance: { ...iqd(0n), unit: unit as ReturnType<typeof iqd>["unit"] },
        active: input.active,
      });
      const made = store.moneyAccounts.at(-1);
      if (made) setBalance(made);
      logAudit(store, "create", input.name);
      return { id };
    },
    "core.bank.list": ({ all }) => store.banks.filter((b) => all || b.active),
    "core.bank.save": (input) => {
      const name = input.name.trim();
      if (!name) fail("bank.name_required", "name");
      const body = {
        name,
        address: input.address ?? "",
        phone1: input.phone1 ?? "",
        phone2: input.phone2 ?? "",
        phone3: input.phone3 ?? "",
        active: input.active ?? true,
      };
      if (input.id) {
        const found = store.banks.find((b) => b.id === input.id);
        if (!found) fail("validation", "id");
        // an update only changes the fields it sends
        Object.assign(found, {
          name,
          address: input.address ?? found.address,
          phone1: input.phone1 ?? found.phone1,
          phone2: input.phone2 ?? found.phone2,
          phone3: input.phone3 ?? found.phone3,
          active: input.active ?? found.active,
        });
        logAudit(store, "update", name);
        return { id: found.id };
      }
      if (store.banks.some((b) => b.name === name)) fail("validation", "name");
      const id = `bank-new-${store.banks.length + 1}`;
      store.banks.push({ id, ...body });
      logAudit(store, "create", name);
      return { id };
    },
    "core.transfer.save": (input) => {
      const from = store.moneyAccounts.find((a) => a.id === input.from_id);
      const to = store.moneyAccounts.find((a) => a.id === input.to_id);
      if (!from) fail("money.account_required", "from_account_id");
      if (!to) fail("money.account_required", "to_account_id");
      if (from === to) fail("money.same_account", "to_account_id");
      const amount = BigInt(input.amount_minor);
      if (amount <= 0n) fail("money.amount_positive", "amount_minor");
      const exchange = from.balance.unit !== to.balance.unit;
      const arrives = exchange ? BigInt(input.to_amount_minor || "0") : amount;
      if (arrives <= 0n) fail("money.to_amount_required", "to_amount_minor");
      from.balance = { ...from.balance, minor: iqd(BigInt(from.balance.minor) - amount).minor };
      to.balance = { ...to.balance, minor: iqd(BigInt(to.balance.minor) + arrives).minor };
      const number = nextNumber(store, "transfer", "T-");
      store.payments.unshift({
        id: `pay-${number}`,
        number,
        kind: "transfer",
        date: input.date,
        party_id: "",
        party_name: "",
        account_id: from.id,
        account_name: from.name,
        to_account_id: to.id,
        amount: { ...from.balance, minor: iqd(amount).minor },
        received: exchange ? { ...to.balance, minor: iqd(arrives).minor } : undefined,
        method: "cash",
        reference: input.memo,
        status: "posted",
      });
      logAudit(store, "post", number);
      return { id: `pay-${number}`, number };
    },
    "core.money.list": () => (demoReceiptsOnly() ? store.payments.filter((p) => p.kind === "receipt") : store.payments),
    "core.exchange.position": () => exchangePosition(store),
    "core.fx.revalue_preview": (input) => revaluation(store, input),
    "core.fx.revalue": (input) => {
      const view = revaluation(store, input);
      if (!view.rows.length) fail("money.nothing_to_revalue", "rate");
      revalued(store).set(input.unit.trim().toUpperCase(), view.rate);
      const number = nextNumber(store, "journal", "J-");
      logAudit(store, "post", number);
      return { ...view, id: `rev-${number}`, number };
    },
    "core.payment.void": ({ id }) => {
      const pay = store.payments.find((p) => p.id === id);
      if (pay?.status !== "posted") fail("validation", "id");
      pay.status = "void";
      const received = pay.kind === "receipt";
      const [minor, inBase] = [BigInt(pay.amount.minor), BigInt(pay.base_minor ?? pay.amount.minor)];
      const account = store.moneyAccounts.find((a) => a.id === pay.account_id);
      if (account?.balance.unit === pay.amount.unit)
        account.balance = {
          unit: pay.amount.unit,
          minor: intStr((BigInt(account.balance.minor) + (received ? -minor : minor)).toString()),
        };
      const party = store.parties.find((p) => p.id === pay.party_id);
      if (party && !pay.received) party.balance = iqd(big(party.balance) + (received ? inBase : -inBase));
      const inv = store.invoices.find((i) => i.payments.some((p) => p.id === id));
      if (inv) {
        inv.payments = inv.payments.filter((p) => p.id !== id);
        inv.paid = iqd(big(inv.paid) - inBase);
        inv.pay_status = big(inv.paid) > 0n ? "partial" : "unpaid";
      }
      logAudit(store, "void", pay.number);
      return { ok: true };
    },
    "core.rate.quote": ({ unit, date, live, source }) => {
      const base = baseCode();
      if (unit === base) return { unit, base, rate: null, source: "base", at: "", from: "base" as const };
      if (live) {
        const src = source || "er_api";
        if (src !== "er_api" && src !== "iran_market") fail("validation", "source");
        const rate = mockFakeRate(base, unit);
        if (!rate) fail("money.rate_missing", "rate");
        return { unit, base, rate, source: src, at: mockStamp(), from: "live" as const };
      }
      const rows = store.settings.rates.filter((r) => r.code === unit);
      const dated = rows
        .filter((r) => r.date && date && r.date <= date)
        .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
      const row = dated[0] ?? rows.find((r) => !r.date);
      return {
        unit,
        base,
        rate: row?.rate ?? null,
        source: row ? "table" : "none",
        at: row?.at ?? "",
        from: "table" as const,
        rate_date: row?.date ?? null,
        stale: !!row && !!date && !!row.date && row.date < date,
      };
    },
    "core.rate.set": ({ code, rate, date }) => {
      if (!/^\d+(\.\d{1,12})?$/.test(rate.trim()) || !(Number(rate) > 0)) fail("money.rate_positive", "rate");
      const day = date ?? new Date().toISOString().slice(0, 10);
      store.settings.rates = store.settings.rates.filter((r) => !(r.code === code && r.date === day));
      store.settings.rates.push({ code, rate: rate.trim(), date: day, at: mockStamp() });
      return { ok: true };
    },
    "core.money.save": (input) => {
      const partyId = input.party_id || store.invoices.find((i) => i.id === input.invoice_id)?.party_id;
      const party = partyId ? partyBy(store, partyId) : null;
      const account = store.moneyAccounts.find((a) => a.id === input.account_id);
      if (!account) fail("money.account_required", "account_id");
      const amount = BigInt(input.amount_minor);
      if (amount <= 0n) fail("money.amount_positive", "amount");
      const unit = account.balance.unit;
      const foreign = unit !== baseCode();
      let frozen: { base: bigint; rate: string; source: string; at: string } | null = null;
      if (foreign) {
        let rate = input.rate?.trim() ?? "";
        let src = input.rate_source || "manual";
        let at = input.rate_at ?? "";
        if (!rate && input.live_rate) {
          rate = mockFakeRate(baseCode(), unit) ?? "";
          src = input.rate_source || "er_api";
          at = mockStamp();
        }
        if (!rate) {
          const row = store.settings.rates.find((r) => r.code === unit);
          rate = row?.rate ?? "";
          src = "table";
          at = row?.at ?? "";
        }
        if (!rate) fail("money.rate_missing", "rate");
        if (!(Number(rate) > 0)) fail("money.rate_positive", "rate");
        frozen = { base: mockConvert(amount, unit, rate, baseCode()), rate, source: src, at };
      }
      const number = nextNumber(store, input.kind, input.kind === "receipt" ? "R-" : "PY-");
      const doc = {
        id: `pay-${number}`,
        number,
        kind: input.kind,
        date: input.date,
        party_id: party?.id ?? null,
        party_name: party?.name ?? "",
        account_id: account.id,
        account_name: account.name,
        amount: foreign ? { unit, minor: intStr(amount.toString()) } : iqd(amount),
        method: input.method,
        reference: input.reference,
        ...(input.destination_account?.trim() ? { destination_account: input.destination_account.trim() } : {}),
        ...(input.destination_name?.trim() ? { destination_name: input.destination_name.trim() } : {}),
        status: "posted" as const,
        ...(frozen
          ? { base_minor: frozen.base.toString(), rate: frozen.rate, rate_source: frozen.source, rate_at: frozen.at }
          : { base_minor: null, rate: null, rate_source: null, rate_at: null }),
      };
      store.payments.unshift(doc as never);
      const inBase = frozen ? frozen.base : amount;
      account.balance = foreign
        ? {
            unit,
            minor: intStr((BigInt(account.balance.minor) + (input.kind === "receipt" ? amount : -amount)).toString()),
          }
        : iqd(big(account.balance) + (input.kind === "receipt" ? amount : -amount));
      if (party) party.balance = iqd(big(party.balance) + (input.kind === "receipt" ? -inBase : inBase));
      if (input.invoice_id) {
        const inv = store.invoices.find((i) => i.id === input.invoice_id);
        if (inv) {
          const debt = inv.owed_unit ?? baseCode();
          const settled = input.settle_minor && unit !== debt ? BigInt(input.settle_minor) : null;
          const books =
            settled === null
              ? inBase
              : debt === baseCode()
                ? settled
                : mockConvert(settled, debt, inv.rate ?? "0", baseCode());
          inv.paid = iqd(big(inv.paid) + books);
          inv.pay_status = big(inv.paid) >= big(inv.total) ? "paid" : "partial";
          const cheque =
            doc.method === "cheque"
              ? { id: `chq-${doc.id}`, status: "on_hand" as const, direction: "received" as const }
              : null;
          if (cheque)
            store.cheques.unshift({
              ...cheque,
              number: input.reference || number,
              bank: input.cheque_bank ?? "",
              party_name: doc.party_name,
              amount: doc.amount,
              due_date: input.cheque_due_date || doc.date,
              direction: input.kind === "receipt" ? "received" : "issued",
              status: input.kind === "receipt" ? "on_hand" : "issued",
              endorsed_to: "",
              payment_id: doc.id,
            });
          inv.payments.push({
            ...(cheque ? { cheque: { ...cheque, direction: input.kind === "receipt" ? "received" : "issued" } } : {}),
            id: doc.id,
            number,
            date: doc.date,
            method: doc.method,
            amount: doc.amount,
            ...(settled === null ? {} : { settled: { unit: debt, minor: intStr(String(settled)) } }),
          });
        }
      }
      logAudit(store, "post", number);
      return { id: doc.id, number };
    },
    "core.document.list": (input) => {
      const wanted = (input.number ?? "").toLowerCase();
      const first = new Set(store.journals.filter((j) => j.opening).map((j) => j.id));
      return documents(store).filter(
        (d) => (!input.opening || first.has(d.id)) && d.number.toLowerCase().includes(wanted),
      );
    },
    "core.account.list": () => store.accounts,
    "core.account.save": (input) => {
      if (!input.code.trim()) fail("account.code_required", "code");
      if (!input.name.trim()) fail("account.name_required", "name");
      if (store.accounts.some((a) => a.code === input.code && a.id !== input.id)) fail("account.code_taken", "code");
      const parent = store.accounts.find((a) => a.id === input.parent_id);
      if (input.parent_id && (!parent?.is_group || parent.type !== input.type || parent.id === input.id)) {
        fail("account.parent_invalid", "parent_id");
      }
      const fields = {
        code: input.code,
        name: input.name,
        type: input.type,
        parent_id: input.parent_id,
        is_group: input.is_group,
        active: input.active,
      };
      if (input.id) {
        const found = store.accounts.find((a) => a.id === input.id);
        if (!found) fail("validation", "id");
        const used = BigInt(found.balance.minor) !== 0n || store.accounts.some((a) => a.parent_id === found.id);
        if (used && (found.type !== input.type || found.is_group !== input.is_group)) fail("account.in_use", "type");
        if (used && !input.active) fail("account.has_balance", "active");
        Object.assign(found, fields);
        logAudit(store, "update", found.code);
        return { id: found.id };
      }
      const id = `acc-${input.code}`;
      store.accounts.push({ id, ...fields, balance: iqd(0n) });
      store.accounts.sort((a, b) => a.code.localeCompare(b.code));
      logAudit(store, "create", input.code);
      return { id };
    },
    "core.currency.list": () => store.currencies,
    "core.currency.save": (input) => {
      if (!input.name.trim()) fail("currency.name_required", "name");
      if (input.id) {
        const found = store.currencies.find((c) => c.id === input.id);
        if (!found) fail("validation", "id");
        if (found.base && !input.active) fail("currency.base", "active");
        Object.assign(found, { name: input.name, active: input.active });
        return { id: found.id };
      }
      const code = input.code.trim().toUpperCase();
      if (!/^[A-Z0-9]{3,8}$/.test(code)) fail("currency.code_invalid", "code");
      if (store.currencies.some((c) => c.code === code)) fail("currency.code_taken", "code");
      const id = `cur-${code}`;
      store.currencies.push({ id, code, name: input.name, scale: input.scale, active: input.active, base: false });
      return { id };
    },
    "core.ledger.get": ({ account_id }) => ledger(store, account_id),
    "core.journal.post": (input) => {
      if (input.lines.length < 2) fail("journal.two_lines", "lines");
      const dr = input.lines.reduce((s, l) => s + BigInt(l.debit_minor), 0n);
      const cr = input.lines.reduce((s, l) => s + BigInt(l.credit_minor), 0n);
      if (dr !== cr || dr === 0n) fail("journal.unbalanced", "lines");
      const lock = store.closedDays?.at(-1);
      if (lock && input.date <= lock)
        throw new MockFailure(errorEnvelope("period_closed", "conflict", { params: { date: input.date, lock } }));
      const number = nextNumber(store, "journal", "J-");
      const money = (unit: string | undefined, minor: string) => ({ unit: unit || baseCode(), minor: intStr(minor) });
      const cash = input.lines
        .filter((l) => store.moneyAccounts.some((a) => a.id === l.account_id))
        .map((l) => ({ account_id: l.account_id, minor: BigInt(l.debit_minor) - BigInt(l.credit_minor) }));
      for (const l of cash) addToMoneyAccount(store, l.account_id, l.minor);
      store.journals.unshift({
        id: `jr-${number}`,
        number,
        date: input.date,
        memo: input.memo,
        total: dr,
        cash,
        lines: input.lines.map((l) => ({
          account: [...store.moneyAccounts, ...store.accounts].find((a) => a.id === l.account_id)?.name ?? "",
          party: store.parties.find((p) => p.id === l.party_id)?.name ?? "",
          debit: money(l.unit, l.debit_minor),
          credit: money(l.unit, l.credit_minor),
          memo: l.memo ?? "",
          ...(l.rate ? { rate: l.rate } : {}),
        })),
      });
      logAudit(store, "post", number);
      return { id: `jr-${number}`, number };
    },
    // the mock desk has one admin user, so nothing is ever held: approving is a no-op
    "core.journal.approve": () => ({ approved: 0, skipped: 0 }),
    "core.journal.reject": () => fail("bad_transition", "entry_id"),
    "core.journal.get": ({ entry_id }) => {
      const entry = store.journals.find((j) => j.id === entry_id);
      if (!entry) fail("not_found", "entry_id");
      return {
        id: entry.id,
        number: entry.number,
        date: entry.date,
        memo: entry.memo,
        state: entry.reversed ? "reversed" : "posted",
        // the mock keeps only the entry total: shown as one balanced debit/credit pair
        lines: entry.lines ?? [
          { account: "1100", party: "", debit: iqd(entry.total), credit: iqd(0n), memo: entry.memo },
          { account: "3100", party: "", debit: iqd(0n), credit: iqd(entry.total), memo: entry.memo },
        ],
      };
    },
    "core.journal.reverse": ({ entry_id, date }) => {
      const entry = store.journals.find((j) => j.id === entry_id);
      if (!entry || entry.reversed || entry.mirror) fail("validation", "entry_id");
      entry.reversed = true;
      giveBack(store, entry);
      const number = nextNumber(store, "journal", "J-");
      entry.reversed_by = number;
      store.journals.unshift({ id: `jr-${number}`, number, date, memo: entry.memo, total: entry.total, mirror: true });
      logAudit(store, "void", entry.number);
      return { id: `jr-${number}`, number };
    },
    // the mock desk has no gold documents in this list: a void is the same reversing entry
    "core.document.void": ({ id }) => {
      const entry = store.journals.find((j) => j.id === id);
      if (!entry || entry.reversed || entry.mirror) fail("validation", "id");
      entry.reversed = true;
      giveBack(store, entry);
      const number = nextNumber(store, "journal", "J-");
      entry.reversed_by = number;
      store.journals.unshift({
        id: `jr-${number}`,
        number,
        date: entry.date,
        memo: entry.memo,
        total: entry.total,
        mirror: true,
      });
      logAudit(store, "void", entry.number);
      return { ok: true };
    },
    "core.opening.post": (input) => {
      if (input.lines.length === 0) fail("validation", "lines");
      const total = input.lines.reduce((s, l) => s + BigInt(l.amount_minor), 0n);
      const sign = input.kind === "capital_out" ? -1n : 1n;
      const opening = input.lines.flatMap((l) =>
        "account_id" in l ? [{ account_id: l.account_id, minor: sign * BigInt(l.amount_minor) }] : [],
      );
      for (const l of opening) addToMoneyAccount(store, l.account_id, l.minor);
      const number = nextNumber(store, "journal", "J-");
      store.journals.unshift({ id: `jr-${number}`, number, date: input.date, memo: input.memo, total, opening });
      logAudit(store, "post", number);
      return { id: `jr-${number}`, number };
    },
    "core.report.run": ({ id, from, to }) => runReport(store, id, from, to),
    "core.inbox.list": () => store.inbox,
    "core.inbox.resolve": ({ id, decision }) => {
      const item = store.inbox.find((i) => i.id === id);
      if (item) item.status = decision;
      logAudit(store, "approve", id);
      return { ok: true };
    },
    "core.inbox.resolve_many": ({ code, decision }) => {
      const hits = store.inbox.filter((i) => i.status === "open" && i.kind === "approval" && i.code === code);
      for (const i of hits) i.status = decision;
      if (hits.length > 0) logAudit(store, "approve", code);
      return { ok: true, resolved: hits.length };
    },
    "core.audit.list": (q) => auditPage(store.audit, q ?? {}),
    "core.settings.get": () => {
      const profile = editionOf(store);
      const locked = currencyLocked(store);
      const settings = { ...store.settings, profile: { ...store.settings.profile, currency_locked: locked } };
      return profile ? { ...settings, edition: { profile } } : settings;
    },
    "core.member.invite": () => ({ token: `demo-invite-${store.settings.users.length}` }),
    "core.account.password": () => ({ ok: true }),
    "core.account.totp": () => ({ enabled: false, recovery_left: 0 }),
    "core.account.totp_setup": () => ({
      secret: "JBSWY3DPEHPK3PXP",
      otpauth_url: "otpauth://totp/Sarbast:demo?secret=JBSWY3DPEHPK3PXP&issuer=Sarbast",
    }),
    "core.account.totp_enable": () => ({ recovery_codes: ["ABCD-EFGH-IJKL-MNOP", "QRST-UVWX-YZ23-4567"] }),
    "core.account.totp_disable": () => ({ ok: true }),
    "core.member.password": () => ({ ok: true }),
    "core.company.list": (q) => {
      const gone = archivedOf(store);
      const rows = [
        {
          slug: "demo",
          name: store.settings.company.name,
          current: true,
          archived: gone.has("demo"),
          email: store.settings.company.email ?? "",
          phone: store.settings.company.phone,
        },
        {
          slug: "demo-old",
          name: `${store.settings.company.name} (old)`,
          current: false,
          archived: gone.has("demo-old"),
          email: "",
          phone: "",
        },
      ].map((c) => ({ ...c, status: c.archived ? ("archived" as const) : ("active" as const) }));
      return rows.filter((c) => (q as { include_archived?: boolean } | undefined)?.include_archived || !c.archived);
    },
    "core.company.archive": ({ slug, archived }) => {
      const gone = archivedOf(store);
      if (archived && slug === "demo") fail("validation", "slug");
      if (archived) gone.add(slug);
      else gone.delete(slug);
      return { ok: true };
    },
    "core.company.create": ({ name }) => ({ slug: "test-company", name }),
    "core.company.switch": () => ({ ok: true }),
    "core.rates.fetch": () => {
      const at = new Date().toISOString();
      store.settings.rates = store.settings.rates.map((r) => ({ ...r, at }));
      return { ok: true, missing: [], source: "mock" };
    },
    "core.backup.run": ({ password, label }) => {
      if (password && password.length < 8) fail("backup.password", "password");
      const at = new Date().toISOString();
      store.settings.backup = { ...store.settings.backup, last_backup: at };
      const plain = mockBackup(store.settings.company);
      const content = password ? mockSeal(plain, password) : plain;
      const slug = (x: string) =>
        x
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 30);
      const parts = [slug(store.companyName ?? ""), at.slice(0, 10), slug(label ?? "")].filter(Boolean);
      const file_name = `sarbast-backup-${parts.join("-")}.ndjson${password ? ".sealed" : ""}`;
      return { file_name, content, tables: 1, rows: 1, last_backup: at, sealed: Boolean(password) };
    },
    ...excelImportHandlers(fail, mockStamp),
    ...stockHandlers(store, fail),
    ...artHandlers(store, fail),
    ...shopStockHandlers(store, fail),
    ...yearHandlers(store, fail),
    ...portalHandlers(store, fail),
    "core.excel.export": ({ as }) => ({
      export_id: "mock-export",
      folder: "Sarbast-Excel/mock",
      files: [{ path: "02-Catalog/Gold-Items.xlsx", model: "gold.item", mode: "rw", rows: 0, bytes: 0, sha256: "" }],
      rows: 0,
      file_count: 1,
      ...(as === "files" ? {} : { zip_name: "Sarbast-Excel.zip", zip_b64: "UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==" }),
    }),
    "core.backup.get": ({ name }) => ({ file_name: name, content: mockBackup(store.settings.company) }),
    "core.backup.check": ({ content, password }) => {
      const r = mockInspect(content, password);
      return {
        sealed: r.sealed,
        checksum: r.meta ? ("ok" as const) : ("none" as const),
        app_version: r.meta?.app_version ?? "",
        schema_version: r.meta?.schema_version ?? 0,
        created_at: r.meta?.created_at ?? "",
        company: r.company.name,
        tables: ["setup_company"],
        rows: r.rows,
        target_entries: store.journals.length,
        target_empty: store.journals.length === 0,
        confirm_word: "RESTORE",
      };
    },
    "core.zhmeryar.read": () => {
      importPolls = 0;
      return { token: "demo", shops: [demoImportShop] };
    },
    "core.zhmeryar.commit": () => ({ ok: true }),
    "core.zhmeryar.staff": () => ({
      items: [
        { name: "کاربر نمونهٔ یک", email: "staff1@example.test", role: "storekeeper" },
        { name: "کاربر نمونهٔ دو", email: null, role: "storekeeper" },
      ],
    }),
    "core.zhmeryar.status": ({ token }) => {
      if (token !== "demo") fail("import.gone");
      importPolls = Math.min(importPolls + 1, 4);
      const total = 182;
      if (importPolls < 4)
        return { state: "running" as const, done: importPolls * 50, total, report: null, error: null };
      return { state: "done" as const, done: total, total, report: demoImportReport, error: null };
    },
    "core.backup.restore": ({ content: file, password, confirm }) => {
      if (confirm !== "RESTORE") fail("backup.confirm", "confirm");
      const r = mockInspect(file, password);
      if (store.journals.length > 0) fail("backup.not_empty", "content");
      const previous = mockBackup(store.settings.company);
      store.settings.company = r.company;
      store.companyName = store.settings.company.name;
      logAudit(store, "settings", "restore");
      const sealed = Boolean(password);
      return {
        tables: 1,
        rows: r.rows,
        previous_name: `sarbast-before-restore.ndjson${sealed ? ".sealed" : ""}`,
        previous: sealed ? mockSeal(previous, password ?? "") : previous,
        previous_sealed: sealed,
        ledger: { entries: 0, lines: 0, unbalanced: 0, ok: true },
      };
    },
    "core.device.revoke": ({ id }) => {
      const d = store.settings.devices.find((x) => x.id === id);
      if (!d) fail("auth.session_not_found", "id");
      if (d.current) fail("validation", "id");
      store.settings.devices = store.settings.devices.filter((x) => x.id !== id);
      return { ok: true };
    },
    "core.settings.save": (patch) => {
      switch (patch.section) {
        case "company":
          if (!patch.value.name.trim()) fail("company.name_required", "name");
          store.settings.company = patch.value;
          store.companyName = patch.value.name;
          break;
        case "sales":
          store.settings.sales = patch.value;
          break;
        case "profile":
          if (currencyLocked(store) && patch.value.currency !== store.settings.profile.currency)
            fail("profile.currency_locked", "currency");
          store.settings.profile = patch.value;
          break;
        case "numbering":
          store.settings.numbering = patch.value;
          break;
        case "print":
          store.settings.print = patch.value;
          break;
        case "columns":
          store.settings.columns = patch.value;
          break;
        case "backup":
          store.settings.backup = patch.value;
          break;
        case "attachments":
          if (patch.value.max_mb < 1 || patch.value.max_mb > 25) fail("validation", "max_mb");
          if (patch.value.max_files < 1 || patch.value.max_files > 50) fail("validation", "max_files");
          store.settings.attachments = patch.value;
          break;
        case "rates":
          store.settings.rates = patch.value.map((r) => ({ ...r, at: new Date().toISOString() }));
          break;
        // the edition is chosen once at first setup and fixed after it, so records never mix
        case "edition":
        case "modules":
          fail("validation", "edition");
          break;
        case "user": {
          const index = store.settings.users.findIndex((u) => u.id === patch.value.id);
          if (index >= 0) store.settings.users[index] = patch.value;
          else store.settings.users.push({ ...patch.value, id: `u-${store.settings.users.length + 1}` });
          break;
        }
      }
      logAudit(store, "settings", patch.section);
      return { ok: true };
    },
    // a small stand-in: equal parts, flat interest, no late or early rates
    "core.instalment.list": ({ date }) =>
      store.instalments.map((p) => ({
        ...p,
        lines: p.lines.map((l) => ({ ...l, overdue_days: l.status === "open" ? lateDays(l.due_date, date) : 0 })),
      })),
    "core.instalment.due": ({ date, days, party_id }) => {
      const on = date ?? new Date().toISOString().slice(0, 10);
      const horizon = Date.parse(on) + (days ?? 30) * 86_400_000;
      const overdue: InstalmentDue[] = [];
      const upcoming: InstalmentDue[] = [];
      for (const p of store.instalments) {
        if (p.status !== "active" || (party_id && p.party_id !== party_id)) continue;
        for (const l of p.lines) {
          if (l.status !== "open" || Date.parse(l.due_date) > horizon) continue;
          const item: InstalmentDue = {
            id: l.id,
            plan_id: p.id,
            invoice_number: p.invoice_number,
            party_id: p.party_id,
            party_name: p.party_name,
            seq: l.seq,
            due_date: l.due_date,
            payable: iqd(big(l.amount) - big(l.received_part)),
            overdue_days: lateDays(l.due_date, on),
            cheque_number: l.cheque_number,
          };
          (Date.parse(l.due_date) < Date.parse(on) ? overdue : upcoming).push(item);
        }
      }
      const byDue = (a: InstalmentDue, b: InstalmentDue) => a.due_date.localeCompare(b.due_date);
      return { overdue: overdue.sort(byDue), upcoming: upcoming.sort(byDue) };
    },
    "core.instalment.reminder_settings": () => reminderRule.get(store) ?? { enabled: false, days: intStr("3") },
    "core.instalment.reminder_save": ({ enabled, days }) => {
      const n = Number.parseInt(days, 10);
      if (!Number.isInteger(n) || n < 1 || n > 60) fail("validation", "days");
      const next = { enabled, days: intStr(String(n)) };
      reminderRule.set(store, next);
      return next;
    },
    "core.instalment.reminder_send": ({ date }) => {
      const rule = reminderRule.get(store) ?? { enabled: false, days: intStr("3") };
      if (!rule.enabled) return { enabled: false, sent: 0, already: 0, no_phone: 0 };
      const on = date ?? new Date().toISOString().slice(0, 10);
      const horizon = Date.parse(on) + Number(rule.days) * 86_400_000;
      const done = reminded.get(store) ?? new Set<string>();
      reminded.set(store, done);
      let sent = 0;
      let already = 0;
      for (const p of store.instalments) {
        if (p.status !== "active") continue;
        for (const l of p.lines) {
          const t = Date.parse(l.due_date);
          if (l.status !== "open" || t < Date.parse(on) || t > horizon) continue;
          const key = `${l.id}:${l.due_date}`;
          if (done.has(key)) already += 1;
          else {
            done.add(key);
            sent += 1;
          }
        }
      }
      return { enabled: true, sent, already, no_phone: 0 };
    },
    "core.transfer_read.list": () => store.transferRequests,
    "core.transfer_read.create": (input) => {
      const party = partyBy(store, input.party_id);
      if (big(input.amount_minor) <= 0n) fail("validation", "amount");
      const id = `tr-${store.transferRequests.length + 1}`;
      const amount = iqd(big(input.amount_minor));
      store.transferRequests.unshift({
        id,
        party_id: party.id,
        party_name: party.name,
        account_ref: input.account_ref,
        bank: input.bank,
        payee_name: input.payee_name,
        date: input.date,
        status: "open",
        amount,
        announced: iqd(0n),
        unassigned: amount,
        payers: [],
        deposits: [],
      });
      logAudit(store, "create", party.name);
      return { id };
    },
    "core.transfer_read.assign": ({ request_id, party_id, amount_minor }) => {
      const request = store.transferRequests.find((r) => r.id === request_id);
      if (request?.status !== "open") fail("bad_transition");
      if (party_id === request.party_id) fail("money.same_party", "party_id");
      const party = partyBy(store, party_id);
      const amount = big(amount_minor);
      if (amount <= 0n || amount > big(request.unassigned)) fail("over_allocation", "amount");
      request.unassigned = iqd(big(request.unassigned) - amount);
      const share = request.payers.find((p) => p.party_id === party.id);
      if (share) {
        share.assigned = iqd(big(share.assigned) + amount);
        share.pending = iqd(big(share.pending) + amount);
      } else {
        request.payers.push({
          party_id: party.id,
          party_name: party.name,
          assigned: iqd(amount),
          announced: iqd(0n),
          pending: iqd(amount),
        });
      }
      return { id: `${request.id}-a${request.payers.length}` };
    },
    "core.transfer_read.announce": ({ request_id, party_id, amount_minor, tracking_code, date }) => {
      const request = store.transferRequests.find((r) => r.id === request_id);
      if (request?.status !== "open") fail("bad_transition");
      const share = request.payers.find((p) => p.party_id === party_id);
      const amount = big(amount_minor);
      if (!share || amount <= 0n || amount > big(share.pending)) fail("over_allocation", "amount");
      share.pending = iqd(big(share.pending) - amount);
      share.announced = iqd(big(share.announced) + amount);
      request.announced = iqd(big(request.announced) + amount);
      if (big(request.announced) >= big(request.amount)) request.status = "closed";
      // the creditor is owed less and the payer owes less
      const creditor = partyBy(store, request.party_id);
      const payer = partyBy(store, party_id);
      creditor.balance = iqd(big(creditor.balance) + amount);
      payer.balance = iqd(big(payer.balance) - amount);
      const id = `${request.id}-d${request.deposits.length + 1}`;
      request.deposits.push({
        id,
        party_name: share.party_name,
        amount: iqd(amount),
        date,
        tracking_code,
        status: "posted",
      });
      logAudit(store, "create", tracking_code);
      return { id };
    },
    "core.transfer_read.cancel": ({ request_id, party_id, amount_minor }) => {
      const request = store.transferRequests.find((r) => r.id === request_id);
      const share = request?.payers.find((p) => p.party_id === party_id);
      if (request?.status !== "open" || !share || big(share.pending) <= 0n) fail("over_allocation", "amount");
      // E20: a partial cancel gives back only the asked amount; none asked = all of the pending
      const back = amount_minor ? big(amount_minor) : big(share.pending);
      if (back <= 0n || back > big(share.pending)) fail("over_allocation", "amount");
      request.unassigned = iqd(big(request.unassigned) + back);
      share.assigned = iqd(big(share.assigned) - back);
      share.pending = iqd(big(share.pending) - back);
      return { ok: true };
    },
    // E23: a bank error on a deposit: reverse it and announce it again for the right payer / amount
    "core.transfer_read.correct": ({ id, party_id, amount_minor, tracking_code, date }) => {
      const owner = store.transferRequests.find((r) => r.deposits.some((d) => d.id === id));
      const deposit = owner?.deposits.find((d) => d.id === id);
      if (!owner || deposit?.status !== "posted") fail("validation", "id");
      const amount = big(amount_minor);
      if (amount <= 0n) fail("validation", "amount_minor");
      const old = owner.payers.find((p) => p.party_name === deposit.party_name);
      const creditor = partyBy(store, owner.party_id);
      if (old) {
        old.announced = iqd(big(old.announced) - big(deposit.amount));
        old.assigned = iqd(big(old.assigned) - big(deposit.amount));
        const oldParty = partyBy(store, old.party_id);
        oldParty.balance = iqd(big(oldParty.balance) + big(deposit.amount));
      }
      creditor.balance = iqd(big(creditor.balance) - big(deposit.amount));
      owner.announced = iqd(big(owner.announced) - big(deposit.amount));
      owner.unassigned = iqd(big(owner.unassigned) + big(deposit.amount));
      deposit.status = "void";
      if (amount > big(owner.unassigned)) fail("over_allocation", "amount_minor");
      let share = owner.payers.find((p) => p.party_id === party_id);
      if (!share) {
        share = {
          party_id,
          party_name: partyBy(store, party_id).name,
          assigned: iqd(0n),
          pending: iqd(0n),
          announced: iqd(0n),
        };
        owner.payers.push(share);
      }
      owner.unassigned = iqd(big(owner.unassigned) - amount);
      share.assigned = iqd(big(share.assigned) + amount);
      share.announced = iqd(big(share.announced) + amount);
      owner.announced = iqd(big(owner.announced) + amount);
      creditor.balance = iqd(big(creditor.balance) + amount);
      const payer = partyBy(store, party_id);
      payer.balance = iqd(big(payer.balance) - amount);
      owner.status = big(owner.announced) >= big(owner.amount) ? "closed" : "open";
      const newId = `${owner.id}-d${owner.deposits.length + 1}`;
      owner.deposits.push({
        id: newId,
        party_name: share.party_name,
        amount: iqd(amount),
        date,
        tracking_code,
        status: "posted",
      });
      logAudit(store, "update", tracking_code);
      return { id: newId };
    },
    "core.transfer_read.void": ({ id }) => {
      const request = store.transferRequests.find((r) => r.id === id);
      if (request) {
        if (big(request.announced) > 0n) fail("bad_transition");
        request.status = "void";
        return { ok: true };
      }
      const owner = store.transferRequests.find((r) => r.deposits.some((d) => d.id === id));
      const deposit = owner?.deposits.find((d) => d.id === id);
      if (!owner || deposit?.status !== "posted") fail("validation", "id");
      const share = owner.payers.find((p) => p.party_name === deposit.party_name);
      if (share) {
        share.pending = iqd(big(share.pending) + big(deposit.amount));
        share.announced = iqd(big(share.announced) - big(deposit.amount));
        const creditor = partyBy(store, owner.party_id);
        const payer = partyBy(store, share.party_id);
        creditor.balance = iqd(big(creditor.balance) - big(deposit.amount));
        payer.balance = iqd(big(payer.balance) + big(deposit.amount));
      }
      owner.announced = iqd(big(owner.announced) - big(deposit.amount));
      owner.status = "open";
      deposit.status = "void";
      return { ok: true };
    },
    "core.instalment.create": (input) => {
      const inv = store.invoices.find((i) => i.id === input.invoice_id);
      if (!inv) fail("validation", "invoice_id");
      const open = big(inv.total) - big(inv.paid);
      const down = BigInt(input.down_payment_minor ?? 0);
      if (down < 0n || down >= open) fail("validation", "down_payment_minor");
      const rest = open - down;
      const n = BigInt(input.count);
      if (n < 1n || rest < n) fail("validation", "count");
      const interest = (rest * BigInt(input.interest_bp)) / 10_000n;
      const id = `plan-${store.instalments.length + 1}`;
      const today = new Date().toISOString().slice(0, 10);
      const first =
        input.first_due ?? isoDate(new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10));
      const period = input.period ?? "days";
      const dueOf = (k: number) => {
        const d = new Date(Date.parse(first));
        if (period === "weekly") d.setUTCDate(d.getUTCDate() + 7 * k);
        else if (period === "monthly" || period === "jalali_monthly") d.setUTCDate(d.getUTCDate() + 30 * k);
        else d.setUTCDate(d.getUTCDate() + input.every_days * k);
        return isoDate(d.toISOString().slice(0, 10));
      };
      const cheques = input.cheques ?? [];
      const lines: InstalmentPlan["lines"] = [];
      const push = (due: IsoDate, amount: Money, isDown: boolean) =>
        lines.push({
          id: `${id}-${lines.length + 1}`,
          seq: intStr(String(lines.length + 1)),
          due_date: due,
          amount,
          payable: amount,
          overdue_days: 0,
          status: "open",
          paid_date: null,
          is_down: isDown,
          cheque_number: cheques[lines.length] ?? "",
          received_part: iqd(0n),
        });
      if (down > 0n) push(isoDate(inv.date), iqd(down), true);
      for (let k = 0; k < input.count; k++) {
        const part = (total: bigint) => (k === input.count - 1 ? total - (total / n) * (n - 1n) : total / n);
        push(dueOf(k), iqd(part(rest) + part(interest)), false);
      }
      store.instalments.unshift({
        id,
        invoice_id: inv.id,
        invoice_number: inv.number,
        party_id: inv.party_id,
        party_name: inv.party_name,
        date: inv.date,
        status: "active",
        lines,
      });
      logAudit(store, "create", inv.number);
      return { id };
    },
    "core.instalment.pay": ({ id, account_id, date, fee_minor, discount_minor, amount_minor }) => {
      const plan = store.instalments.find((p) => p.lines.some((l) => l.id === id));
      const line = plan?.lines.find((l) => l.id === id);
      if (!plan || line?.status !== "open") fail("validation", "id");
      const account = store.moneyAccounts.find((a) => a.id === account_id);
      if (!account) fail("money.account_required", "account_id");
      const left = big(line.amount) - big(line.received_part);
      const number = nextNumber(store, "receipt", "R-");
      if (amount_minor !== undefined && BigInt(amount_minor) < left) {
        // a partial receipt settles principal only; charges wait for the final one
        if (BigInt(amount_minor) <= 0n) fail("validation", "amount_minor");
        line.received_part = iqd(big(line.received_part) + BigInt(amount_minor));
        line.payable = iqd(left - BigInt(amount_minor));
        account.balance = iqd(big(account.balance) + BigInt(amount_minor));
        logAudit(store, "post", number);
        return { id: `pay-${number}`, number };
      }
      line.payable = iqd(left + BigInt(fee_minor ?? 0) - BigInt(discount_minor ?? 0));
      line.status = "paid";
      line.paid_date = date;
      if (plan.lines.every((l) => l.status === "paid")) plan.status = "closed";
      account.balance = iqd(big(account.balance) + big(line.payable));
      logAudit(store, "post", number);
      return { id: `pay-${number}`, number };
    },
    "core.instalment.cancel": ({ id }) => {
      store.instalments = store.instalments.filter((p) => p.id !== id);
      return { ok: true };
    },
    "core.cheque.list": () => store.cheques,
    "core.cheque.status": ({ id, status }) => {
      const c = store.cheques.find((x) => x.id === id);
      if (c) c.status = status;
      // A bounced cheque paid nothing: the invoice owes it again.
      if (status === "bounced")
        for (const inv of store.invoices) {
          const row = inv.payments.find((p) => p.cheque?.id === id);
          if (!row) continue;
          inv.payments = inv.payments.filter((p) => p !== row);
          const left = big(inv.paid) - big(row.amount);
          inv.paid = iqd(left > 0n ? left : 0n);
          inv.pay_status = left > 0n ? "partial" : "unpaid";
        }
      return { ok: true };
    },
    "core.cheque.endorse": ({ id, party_id }) => {
      const c = store.cheques.find((x) => x.id === id);
      const party = partyBy(store, party_id);
      if (c?.status === "on_hand") {
        c.status = "endorsed";
        c.endorsed_to = party.name;
        party.balance = iqd(big(party.balance) + big(c.amount));
      }
      return { ok: true };
    },
    "core.bankrec.get": ({ account_id }) => {
      const acc = store.moneyAccounts.find((a) => a.id === account_id) ?? store.moneyAccounts[1];
      const book = store.payments
        .filter((p) => p.account_id === acc?.id)
        .slice(0, 9)
        .map((p) => ({
          id: p.id,
          date: p.date,
          memo: `${p.number} · ${p.party_name}`,
          amount: iqd(p.kind === "receipt" ? big(p.amount) : -big(p.amount)),
          match_id: null as string | null,
        }));
      const statement = book.slice(0, 7).map((b, n) => ({
        id: `st-${n + 1}`,
        date: b.date,
        memo: n % 3 === 0 ? `POS ${b.memo.slice(0, 6)}` : `TRF ${b.memo.slice(0, 6)}`,
        amount: b.amount,
        match_id: null as string | null,
      }));
      statement.push({ id: "st-fee", date: today(store), memo: "BANK FEE", amount: iqd(-15_000), match_id: null });
      for (const [s, b] of store.matches) {
        const sl = statement.find((x) => x.id === s);
        const bl = book.find((x) => x.id === b);
        if (sl) sl.match_id = b;
        if (bl) bl.match_id = s;
      }
      const balance = acc?.balance ?? iqd(0);
      return {
        account_id: acc?.id ?? "",
        statement_balance: iqd(big(balance) - 15_000n),
        book_balance: balance,
        statement,
        book,
      };
    },
    "core.bankrec.match": ({ statement_id, book_id }) => {
      if (book_id) store.matches.set(statement_id, book_id);
      else store.matches.delete(statement_id);
      return { ok: true };
    },
    "core.cashcount.setup": () => ({
      account_id: "acc-1110",
      expected: store.moneyAccounts[0]?.balance ?? iqd(0),
      denominations: ["50000", "25000", "10000", "5000", "1000", "500", "250"].map((d) => intStr(d)),
    }),
    "core.cashcount.save": ({ counted_minor }) => {
      const number = nextNumber(store, "cashcount", "CC-");
      const diff = BigInt(counted_minor) - big(store.moneyAccounts[0]?.balance ?? iqd(0));
      if (diff !== 0n)
        store.inbox.unshift({
          id: `ib-${store.inbox.length + 10}`,
          kind: "exception",
          code: "cash_difference",
          params: { amount: String(diff < 0n ? -diff : diff) },
          created_at: store.now().toISOString(),
          doc_id: null,
          status: "open",
        });
      logAudit(store, "close", number);
      return { id: number, number };
    },
    "core.close.get": () => ({
      business_date: today(store),
      lock_date: store.closedDays?.at(-1) ?? null,
      latest_posted_date:
        (store.invoices
          .filter((i) => i.status !== "draft")
          .map((i) => i.date as string)
          .sort()
          .at(-1) as IsoDate | undefined) ?? null,
      checks: [
        {
          code: "drafts",
          ok: store.invoices.every((i) => i.status !== "draft"),
          count: store.invoices.filter((i) => i.status === "draft").length,
        },
        { code: "cash_count", ok: false, count: 1 },
        {
          code: "approvals",
          ok: !store.inbox.some((i) => i.kind === "approval" && i.status === "open"),
          count: store.inbox.filter((i) => i.kind === "approval" && i.status === "open").length,
        },
        { code: "backup", ok: true, count: 0 },
        { code: "bank_rec", ok: true, count: 0 },
      ],
      periods: store.periods,
    }),
    "core.close.unlock": () => {
      store.closedDays?.pop();
      logAudit(store, "close", "unlock");
      return { ok: true, lock_date: store.closedDays?.at(-1) ?? null };
    },
    "core.close.day": () => {
      (store.closedDays ??= []).push(store.businessDate);
      const next = iso(addDays(new Date(`${store.businessDate}T12:00:00`), 1));
      store.businessDate = next;
      logAudit(store, "close", "day");
      return { ok: true, next_date: next };
    },
    "core.close.year": ({ date }) => {
      const result = store.accounts
        .filter((a) => !a.is_group && (a.type === "income" || a.type === "expense"))
        .reduce((s, a) => s + (a.type === "income" ? 1n : -1n) * BigInt(a.balance.minor), 0n);
      const number = nextNumber(store, "journal", "J-");
      const total = result < 0n ? -result : result;
      store.journals.unshift({ id: `jr-${number}`, number, date, memo: "Year closing", total });
      logAudit(store, "close", number);
      return { id: `jr-${number}`, number };
    },
    "core.close.period": ({ month, status }) => {
      const p = store.periods.find((x) => x.month === month);
      if (p) p.status = status;
      logAudit(store, "close", month);
      return { ok: true };
    },
    "core.import.preview": ({ target, text }) => {
      const rows = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => l.split(/[,\t;]/).map((c) => c.trim()));
      const [header = [], ...body] = rows;
      const issues: Out<"core.import.preview">["issues"] = [];
      body.forEach((row, n) => {
        if (!row[0]) issues.push({ row: n + 1, column: header[0] ?? "name", code: "required" });
        if (target === "items" && row[2] && !/^\d+$/.test(row[2]))
          issues.push({ row: n + 1, column: header[2] ?? "price", code: "number" });
        if (target === "parties" && store.parties.some((p) => p.name === row[0]))
          issues.push({ row: n + 1, column: header[0] ?? "name", code: "duplicate" });
      });
      return { target, columns: header, rows: body.slice(0, 50), issues };
    },
    "core.import.commit": ({ target, text }) => {
      const body = text
        .split(/\r?\n/)
        .slice(1)
        .map((l) => l.split(/[,\t;]/).map((c) => c.trim()))
        .filter((r) => r[0]);
      for (const row of body) {
        if (target === "parties" && !store.parties.some((p) => p.name === row[0]))
          store.parties.push({
            id: `p-${store.parties.length + 1}`,
            code: `C-${String(store.parties.length + 101).padStart(4, "0")}`,
            name: row[0] ?? "",
            kind: "customer",
            phone: row[1] ?? "",
            city: row[2] ?? "",
            balance: iqd(0),
            credit_limit: null,
            phone2: "",
            phone3: "",
            phone4: "",
            group: "",
            active: true,
            tax_id: "",
            address: "",
            notes: "",
            created_on: today(store),
          });
        if (target === "items")
          store.items.push({
            id: `i-${store.items.length + 1}`,
            code: row[1] || `IT-${String(store.items.length + 1).padStart(3, "0")}`,
            name: row[0] ?? "",
            category: "",
            unit: "piece",
            price: iqd(/^\d+$/.test(row[2] ?? "") ? (row[2] ?? "0") : "0"),
            cost: iqd(0),
            on_hand: decStr("0"),
            reorder_level: decStr("0"),
            barcode: "",
            active: true,
          });
      }
      logAudit(store, "create", `import:${target}`);
      return { imported: body.length };
    },
    ...aiHandlers(store, {
      fail,
      post: (d) =>
        handlers["core.expense.save"]({
          kind: d.kind as "expense" | "income",
          reason: d.reason,
          account_id: store.moneyAccounts[0]?.id,
          amount_minor: intStr(BigInt(d.amount_minor)),
          date: d.date,
        }),
    }),
    // The mock has no model: the form opens beside the photo, as without a key.
    "core.ai.purchase.read": () => fail("assistant.no_provider"),
    "core.assistant.ask": ({ question }): Out<"core.assistant.ask"> => {
      const shop = editionOf(store) === "inventory" ? shopAnswer(store, question) : null;
      if (shop) return shop;
      const q = question.toLowerCase();
      const t = today(store);
      const sales = postedSales(store, t, t);
      const has = (...words: string[]) => words.some((w) => q.includes(w));
      if (has("فروش", "sale", "sold", "فرۆش"))
        return {
          key: "sales_today",
          params: { amount: String(sales.reduce((s, i) => s + big(i.total), 0n)), count: String(sales.length) },
          link: "/sales",
        };
      if (has("بده", "طلب", "owe", "receivable", "قەرز")) {
        const top = [...store.parties].sort((a, b) => (big(b.balance) > big(a.balance) ? 1 : -1))[0];
        return {
          key: "top_debtor",
          params: { name: top?.name ?? "", amount: top?.balance.minor ?? "0" },
          link: top ? `/contacts/${top.id}` : null,
        };
      }
      if (has("صندوق", "نقد", "cash", "پارە"))
        return { key: "cash", params: { amount: store.moneyAccounts[0]?.balance.minor ?? "0" }, link: "/money" };
      if (has("موجودی", "کم", "stock", "low"))
        return {
          key: "low_stock",
          params: { count: String(store.items.filter((i) => Number(i.on_hand) <= Number(i.reorder_level)).length) },
          link: "/stock",
        };
      return { key: "unknown", params: {}, link: null };
    },
  };
  return handlers;
}
