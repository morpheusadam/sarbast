/**
 * In-memory fixtures for the mock backend: a jewellery and accessories shop in
 * Erbil (KRG country profile, IQD). Everything is generated from a fixed seed
 * relative to "today", so the UI looks lived-in and screenshots are stable.
 */
import {
  type Account,
  type Bank,
  type Currency,
  type AuditEvent,
  type Cheque,
  type DecStr,
  type DocStatus,
  type Invoice,
  type InvoiceLine,
  type InboxItem,
  type InstalmentPlan,
  type TransferRequest,
  type Item,
  type JournalDetail,
  type IsoDate,
  intStr,
  type MoneyAccount,
  type Party,
  type PayMethod,
  type PaymentDoc,
  type ReportCell,
  type Settings,
  type StockCountSummary,
  type StockMove,
  type StockTransfer,
  type Warehouse,
  decStr,
  isoDate,
} from "@sarbast/client-core";
import type {
  Consignment,
  Fixing,
  GoldSettings,
  GoldTag,
  Karat,
  KaratRate,
  MetalRate,
  UnfixedPosition,
  Wholesaler,
} from "@sarbast/client-gold/contract";
import { addDays, between, big, iqd, iso, pad, pick, rng, round, stamp } from "./util";

/** A box or bank as the store keeps it; what the list adds is worked out when it is asked for. */
export type MockAccount = Omit<MoneyAccount, "code" | "class" | "category" | "counts" | "ledger_id"> &
  Partial<Pick<MoneyAccount, "code" | "class" | "category">>;

export interface Store {
  now: () => Date;
  companyName: string;
  /** Set once the gold switch is saved; the mock forgets it on reload. */
  goldEnabled?: boolean;
  /** Chosen edition profile; unset = derived from goldEnabled. */
  editionProfile?: "general" | "inventory" | "gold";
  pin: string;
  businessDate: IsoDate;
  /** Days closed by the owner, oldest first: nothing posts on or before the last. */
  closedDays?: IsoDate[];
  parties: Party[];
  items: Item[];
  /** `counted` is set on a correction made by counting, not by an amount in or out. */
  moves: (StockMove & { counted?: DecStr })[];
  /** The first one is the default and holds what the others do not. */
  warehouses: Warehouse[];
  /** Stock of the other warehouses by `<warehouse>:<item>`. */
  levels: Map<string, DecStr>;
  transfers: StockTransfer[];
  stockCounts: StockCountSummary[];
  invoices: Invoice[];
  payments: PaymentDoc[];
  moneyAccounts: MockAccount[];
  banks: Bank[];
  accounts: Account[];
  currencies: Currency[];
  journals: {
    id: string;
    number: string;
    date: IsoDate;
    memo: string;
    total: bigint;
    reversed?: boolean;
    /** First-day or owner money: what went into (or out of) which account, so a reversal gives it back. */
    opening?: { account_id: string; minor: bigint }[];
    /** What an expense or a hand-made entry moved in the boxes and banks. */
    cash?: { account_id: string; minor: bigint }[];
    lines?: JournalDetail["lines"];
    /** Number of the reversing entry. */
    reversed_by?: string;
    mirror?: boolean;
  }[];
  inbox: InboxItem[];
  audit: AuditEvent[];
  settings: Settings;
  cheques: Cheque[];
  instalments: InstalmentPlan[];
  transferRequests: TransferRequest[];
  matches: Map<string, string>;
  periods: { month: IsoDate; status: "open" | "closed" | "locked" }[];
  counted: Map<string, string>;
  counters: Record<string, number>;
  gold: {
    rates: KaratRate[];
    metalRates: MetalRate[];
    history: { date: IsoDate; sell_21: bigint; buy_21: bigint; ounce: bigint }[];
    tags: GoldTag[];
    unfixed: UnfixedPosition[];
    fixings: Fixing[];
    consignments: Consignment[];
    wholesalers: Wholesaler[];
    /** Rows of the two server-side gold reports. */
    tagProfit: Record<string, ReportCell>[];
    melted: Record<string, ReportCell>[];
    partyBalances: Record<string, ReportCell>[];
    settings: GoldSettings;
    soldToday: { weight: string; amount: bigint };
  };
}

const CUSTOMERS = [
  ["دلشاد احمد", "اربیل"],
  ["شیلان کریم", "اربیل"],
  ["ریبوار عثمان", "سلیمانیه"],
  ["نسرین حسینی", "اربیل"],
  ["کاوه رسولی", "دهوک"],
  ["بهار جلال", "اربیل"],
  ["آرام مصطفی", "سلیمانیه"],
  ["زانا قادر", "کرکوک"],
  ["لیلا صالح", "اربیل"],
  ["رامین فتاحی", "حلبچه"],
  ["سروه نوری", "اربیل"],
  ["هیمن رشید", "دهوک"],
] as const;

const SUPPLIERS = [
  ["پخش طلای اربیل", "اربیل"],
  ["گالری نقره سلیمانیه", "سلیمانیه"],
  ["شرکت بسته‌بندی آریا", "اربیل"],
  ["واردات ساعت دهوک", "دهوک"],
  ["کارگاه ساخت زرین", "اربیل"],
] as const;

const ITEMS: readonly [string, string, Item["unit"], number, number][] = [
  ["زنجیر نقره ۹۲۵", "نقره", "piece", 85_000, 52_000],
  ["انگشتر نقره نگین‌دار", "نقره", "piece", 120_000, 70_000],
  ["گوشواره نقره حلقه‌ای", "نقره", "piece", 65_000, 38_000],
  ["ساعت مچی کاسیو", "ساعت", "piece", 210_000, 150_000],
  ["ساعت دیواری چوبی", "ساعت", "piece", 95_000, 60_000],
  ["دستبند چرم مردانه", "اکسسوری", "piece", 45_000, 22_000],
  ["گردنبند استیل", "اکسسوری", "piece", 38_000, 17_000],
  ["جعبه جواهر مخملی", "بسته‌بندی", "piece", 15_000, 6_000],
  ["کیسه هدیه ساتن", "بسته‌بندی", "box", 30_000, 14_000],
  ["اسپری تمیزکننده جواهر", "مراقبت", "piece", 18_000, 8_000],
  ["باتری ساعت", "ساعت", "piece", 5_000, 1_500],
  ["پارچه پولیش", "مراقبت", "piece", 7_000, 2_500],
  ["آویز نقره اسم", "نقره", "piece", 75_000, 40_000],
  ["سنجاق سینه", "اکسسوری", "piece", 28_000, 12_000],
];

const USERS = ["سامان (مدیر)", "هیوا", "نگار"];

function buildAccounts(): Account[] {
  const rows: [string, string, Account["type"], string | null, boolean, number][] = [
    ["1", "دارایی‌ها", "asset", null, true, 0],
    ["11", "دارایی‌های جاری", "asset", "1", true, 0],
    ["1110", "صندوق فروشگاه", "asset", "11", false, 18_450_000],
    ["1120", "بانک کوردستان", "asset", "11", false, 64_200_000],
    ["1130", "بانک تجارت اربیل", "asset", "11", false, 21_750_000],
    ["1200", "حساب‌های دریافتنی", "asset", "11", false, 0],
    ["1250", "اسناد دریافتنی (چک)", "asset", "11", false, 12_500_000],
    ["1300", "موجودی کالا", "asset", "11", false, 38_900_000],
    ["1310", "موجودی طلا", "asset", "11", false, 412_600_000],
    ["15", "دارایی‌های ثابت", "asset", "1", true, 0],
    ["1510", "ویترین و تجهیزات", "asset", "15", false, 45_000_000],
    ["1520", "گاوصندوق", "asset", "15", false, 8_000_000],
    ["2", "بدهی‌ها", "liability", null, true, 0],
    ["2100", "حساب‌های پرداختنی", "liability", "2", false, 0],
    ["2150", "اسناد پرداختنی (چک)", "liability", "2", false, 9_000_000],
    ["2200", "مالیات پرداختنی", "liability", "2", false, 3_400_000],
    ["2300", "امانات مشتریان", "liability", "2", false, 6_800_000],
    ["3", "حقوق صاحبان سرمایه", "equity", null, true, 0],
    ["3100", "سرمایه", "equity", "3", false, 450_000_000],
    ["3200", "سود انباشته", "equity", "3", false, 0],
    ["4", "درآمدها", "income", null, true, 0],
    ["4100", "فروش کالا", "income", "4", false, 0],
    ["4200", "فروش طلا", "income", "4", false, 186_400_000],
    ["4300", "اجرت ساخت", "income", "4", false, 22_300_000],
    ["5", "هزینه‌ها", "expense", null, true, 0],
    ["5100", "بهای تمام‌شده کالای فروش‌رفته", "expense", "5", false, 0],
    ["5200", "اجاره مغازه", "expense", "5", false, 9_000_000],
    ["5300", "حقوق و دستمزد", "expense", "5", false, 14_500_000],
    ["5400", "آب، برق و اینترنت", "expense", "5", false, 1_850_000],
    ["5500", "کارمزد بانکی", "expense", "5", false, 420_000],
  ];
  return rows.map(([code, name, type, parent, group, bal]) => ({
    id: `acc-${code}`,
    code,
    name,
    type,
    parent_id: parent ? `acc-${parent}` : null,
    is_group: group,
    balance: iqd(bal),
    // posted by sales only: never offered as an expense category
    ...(code === "5100" ? { system: true } : {}),
    ...(code === "1200" ? { key: "ar" } : code === "2100" ? { key: "ap" } : {}),
  }));
}

export function createStore(now: () => Date): Store {
  const r = rng(1405);
  const today = now();
  const businessDate = iso(today);

  const parties: Party[] = [
    ...CUSTOMERS.map(([name, city], i) => ({ name, city, kind: "customer" as const, i })),
    ...SUPPLIERS.map(([name, city], i) => ({ name, city, kind: "supplier" as const, i: i + 20 })),
    { name: "زرگری برادران نوری", city: "اربیل", kind: "both" as const, i: 40 },
  ].map((p, n) => ({
    id: `p-${n + 1}`,
    code: `${p.kind === "supplier" ? "S" : "C"}-${pad(n + 101, 4)}`,
    name: p.name,
    kind: p.kind,
    phone: `07${pick(r, ["50", "70", "51", "71"])} ${between(r, 100, 999)} ${pad(between(r, 0, 9999), 4)}`,
    city: p.city,
    balance: iqd(0),
    credit_limit: p.kind === "supplier" ? null : iqd(pick(r, [5_000_000, 10_000_000, 20_000_000])),
    phone2: "",
    phone3: "",
    phone4: "",
    group: "",
    active: true,
    tax_id: p.kind === "supplier" ? `${between(r, 100000, 999999)}` : "",
    address: `${p.city}، ${pick(r, ["شقام ۶۰ متری", "بازار قیصریه", "خیابان ۱۰۰ متری", "محله عینکاوه", "خیابان سالم"])}`,
    notes: "",
    created_on: iso(addDays(today, -between(r, 90, 700))),
  }));

  const items: Item[] = ITEMS.map(([name, category, unit, price, cost], i) => ({
    id: `i-${i + 1}`,
    code: `IT-${pad(i + 1, 3)}`,
    name,
    category,
    unit,
    price: iqd(price),
    cost: iqd(cost),
    on_hand: decStr(String(between(r, 0, 40))),
    reorder_level: decStr(String(pick(r, [3, 5, 10]))),
    barcode: `62${pad(between(r, 0, 99999999), 8)}${pad(i, 3)}`,
    active: true,
  }));
  // A couple of items run low so the stock screen has something to warn about.
  const low = [items[3], items[10]];
  for (const item of low) if (item) item.on_hand = decStr("2");

  const users = USERS;
  const invoices: Invoice[] = [];
  const payments: PaymentDoc[] = [];
  const moves: StockMove[] = [];
  const counters: Record<string, number> = { sale: 1000, purchase: 300, receipt: 500, payment: 200, journal: 40 };

  const currencies: Currency[] = [
    { id: "cur-IQD", code: "IQD", name: "دینار عراق", scale: 0, active: true, base: true },
    { id: "cur-USD", code: "USD", name: "دلار آمریکا", scale: 2, active: true, base: false },
  ];
  const banks: Bank[] = [
    {
      id: "bank-1",
      name: "بانک کوردستان",
      address: "اربیل، خیابان ۶۰ متری",
      phone1: "0662 250 1000",
      phone2: "",
      phone3: "",
      active: true,
    },
    {
      id: "bank-2",
      name: "بانک رافدین",
      address: "بغداد، شارع الرشید",
      phone1: "0770 123 4567",
      phone2: "0771 765 4321",
      phone3: "",
      active: true,
    },
    { id: "bank-3", name: "بانک تجارت عراق", address: "", phone1: "", phone2: "", phone3: "", active: true },
  ];
  const moneyAccounts: MockAccount[] = [
    { id: "acc-1110", name: "صندوق فروشگاه", kind: "cash", account_no: "", balance: iqd(18_450_000) },
    {
      id: "acc-1120",
      name: "بانک کوردستان",
      kind: "bank",
      account_no: "IQ12 KURD 0010 2345 6789",
      balance: iqd(64_200_000),
    },
    {
      id: "acc-1130",
      name: "بانک تجارت اربیل",
      kind: "bank",
      account_no: "IQ88 TRAD 0045 1100 2290",
      balance: iqd(21_750_000),
    },
  ];

  const customers = parties.filter((p) => p.kind !== "supplier");
  const suppliers = parties.filter((p) => p.kind !== "customer");

  function makeInvoice(kind: "sale" | "purchase", dayOffset: number, status: DocStatus): Invoice {
    counters[kind] = (counters[kind] ?? 0) + 1;
    const party = kind === "sale" ? pick(r, customers) : pick(r, suppliers);
    const date = addDays(today, -dayOffset);
    const lines: InvoiceLine[] = [];
    const used = new Set<string>();
    const count = between(r, 1, 4);
    for (let k = 0; k < count; k++) {
      const item = pick(r, items);
      if (used.has(item.id)) continue;
      used.add(item.id);
      const qty = between(r, 1, kind === "sale" ? 3 : 12);
      const price = kind === "sale" ? big(item.price) : big(item.cost);
      const discount = kind === "sale" && r() < 0.2 ? round((price * BigInt(qty)) / 20n, 250n) : 0n;
      lines.push({
        item_id: item.id,
        item_name: item.name,
        unit: item.unit,
        qty: decStr(String(qty)),
        unit_price: iqd(price),
        discount: iqd(discount),
        total: iqd(price * BigInt(qty) - discount),
      });
      moves.push({
        id: `mv-${moves.length + 1}`,
        date: iso(date),
        item_id: item.id,
        item_name: item.name,
        doc_no: `${kind === "sale" ? "S" : "P"}-${counters[kind]}`,
        kind: kind === "sale" ? "out" : "in",
        qty: decStr(String(qty)),
      });
    }
    const subtotal = lines.reduce((s, l) => s + big(l.unit_price) * BigInt(l.qty), 0n);
    const discount = lines.reduce((s, l) => s + big(l.discount), 0n);
    const total = subtotal - discount;
    const number = `${kind === "sale" ? "S" : "P"}-${counters[kind]}`;
    const inv: Invoice = {
      id: `inv-${kind}-${counters[kind]}`,
      number,
      kind,
      date: iso(date),
      due_date: iso(addDays(date, kind === "sale" ? 15 : 30)),
      party_id: party.id,
      party_name: party.name,
      total: iqd(total),
      paid: iqd(0),
      status,
      pay_status: "unpaid",
      lines,
      subtotal: iqd(subtotal),
      discount: iqd(discount),
      tax: iqd(0),
      notes: "",
      payments: [],
    };
    if (status === "posted") {
      const roll = r();
      const paid = roll < 0.55 ? total : roll < 0.8 ? round(total / 2n, 1000n) : 0n;
      if (paid > 0n) {
        const pkind = kind === "sale" ? "receipt" : "payment";
        counters[pkind] = (counters[pkind] ?? 0) + 1;
        const method: PayMethod = pick(r, ["cash", "cash", "card", "transfer"]);
        const account = method === "cash" ? moneyAccounts[0] : pick(r, moneyAccounts.slice(1));
        const pay: PaymentDoc = {
          id: `pay-${pkind}-${counters[pkind]}`,
          number: `${pkind === "receipt" ? "R" : "PY"}-${counters[pkind]}`,
          kind: pkind,
          date: iso(date),
          party_id: party.id,
          party_name: party.name,
          account_id: account?.id ?? "acc-1110",
          account_name: account?.name ?? "",
          amount: iqd(paid),
          method,
          reference: inv.number,
          status: "posted",
        };
        payments.push(pay);
        inv.payments.push({ id: pay.id, number: pay.number, date: pay.date, method, amount: pay.amount });
        inv.paid = iqd(paid);
        inv.pay_status = paid >= total ? "paid" : "partial";
      }
      const delta = total - paid;
      party.balance = iqd(big(party.balance) + (kind === "sale" ? delta : -delta));
    }
    return inv;
  }

  for (let d = 59; d >= 0; d--) {
    const perDay = d === 0 ? 4 : between(r, 0, 2);
    for (let k = 0; k < perDay; k++) invoices.push(makeInvoice("sale", d, "posted"));
    if (d % 4 === 0) invoices.push(makeInvoice("purchase", d, "posted"));
  }
  invoices.push(makeInvoice("sale", 0, "draft"));
  invoices.push(makeInvoice("sale", 1, "draft"));
  invoices.push(makeInvoice("purchase", 0, "draft"));
  const voided = makeInvoice("sale", 6, "draft");
  voided.status = "void";
  invoices.push(voided);
  invoices.reverse();
  payments.reverse();

  const accounts = buildAccounts();
  const ar = parties.reduce((s, p) => s + (big(p.balance) > 0n ? big(p.balance) : 0n), 0n);
  const ap = parties.reduce((s, p) => s + (big(p.balance) < 0n ? -big(p.balance) : 0n), 0n);
  const sales = invoices
    .filter((i) => i.kind === "sale" && i.status === "posted")
    .reduce((s, i) => s + big(i.total), 0n);
  const cogs = invoices
    .filter((i) => i.kind === "sale" && i.status === "posted")
    .reduce(
      (s, i) =>
        s +
        i.lines.reduce((t, l) => {
          const item = items.find((x) => x.id === l.item_id);
          return t + (item ? big(item.cost) * BigInt(l.qty) : 0n);
        }, 0n),
      0n,
    );
  const setBal = (code: string, v: bigint) => {
    const a = accounts.find((x) => x.code === code);
    if (a) a.balance = iqd(v);
  };
  setBal("1200", ar);
  setBal("2100", ap);
  setBal("4100", sales);
  setBal("5100", cogs);
  // Retained earnings is the plug that makes the trial balance agree.
  const debitSide = accounts
    .filter((a) => !a.is_group && (a.type === "asset" || a.type === "expense"))
    .reduce((s, a) => s + big(a.balance), 0n);
  const creditSide = accounts
    .filter(
      (a) => !a.is_group && a.code !== "3200" && (a.type === "liability" || a.type === "equity" || a.type === "income"),
    )
    .reduce((s, a) => s + big(a.balance), 0n);
  setBal("3200", debitSide - creditSide);
  // Group balances are the sum of their children.
  const sumGroup = (id: string): bigint => {
    const kids = accounts.filter((a) => a.parent_id === id);
    const total = kids.reduce((s, k) => s + (k.is_group ? sumGroup(k.id) : big(k.balance)), 0n);
    const self = accounts.find((a) => a.id === id);
    if (self) self.balance = iqd(total);
    return total;
  };
  for (const root of accounts.filter((a) => a.parent_id === null)) sumGroup(root.id);

  const ts = (daysAgo: number, h: number, m: number) => stamp(addDays(today, -daysAgo), h, m);
  const lastSale = invoices.find((i) => i.kind === "sale" && i.status === "posted");
  const draftSale = invoices.find((i) => i.kind === "sale" && i.status === "draft");
  const inbox: InboxItem[] = [
    {
      id: "ib-1",
      kind: "approval",
      code: "discount_over_limit",
      params: { doc: lastSale?.number ?? "S-1001", pct: "12" },
      created_at: ts(0, 10, 12),
      doc_id: lastSale?.id ?? null,
      status: "open",
    },
    {
      id: "ib-2",
      kind: "approval",
      code: "credit_limit",
      params: { party: customers[2]?.name ?? "", doc: draftSale?.number ?? "S-1002" },
      created_at: ts(0, 9, 40),
      doc_id: draftSale?.id ?? null,
      status: "open",
    },
    {
      id: "ib-3",
      kind: "approval",
      code: "void_request",
      params: { doc: voided.number, user: "هیوا" },
      created_at: ts(1, 17, 5),
      doc_id: voided.id,
      status: "open",
    },
    {
      id: "ib-4",
      kind: "exception",
      code: "negative_stock",
      params: { item: items[3]?.name ?? "" },
      created_at: ts(0, 11, 2),
      doc_id: null,
      status: "open",
    },
    {
      id: "ib-5",
      kind: "exception",
      code: "cash_difference",
      params: { amount: "25000" },
      created_at: ts(1, 21, 30),
      doc_id: null,
      status: "open",
    },
    {
      id: "ib-6",
      kind: "exception",
      code: "cheque_due",
      params: { count: "2" },
      created_at: ts(0, 8, 0),
      doc_id: null,
      status: "open",
    },
    {
      id: "ib-7",
      kind: "ai_draft",
      code: "draft_purchase",
      params: { party: suppliers[2]?.name ?? "", amount: "1450000" },
      created_at: ts(0, 12, 20),
      doc_id: null,
      status: "open",
    },
    {
      id: "ib-8",
      kind: "ai_draft",
      code: "draft_reminder",
      params: { count: "4" },
      created_at: ts(1, 9, 15),
      doc_id: null,
      status: "open",
    },
  ];

  const actions: AuditEvent["action"][] = ["create", "post", "update", "login", "post", "approve", "void", "settings"];
  const audit: AuditEvent[] = Array.from({ length: 48 }, (_, n) => {
    const action = pick(r, actions);
    const inv = pick(r, invoices);
    const user = pick(r, users);
    const about = action !== "login" && action !== "settings";
    return {
      id: `au-${n + 1}`,
      at: ts(Math.floor(n / 6), 18 - (n % 6) * 2, between(r, 0, 59)),
      user,
      user_id: `usr-${users.indexOf(user) + 1}`,
      action,
      entity: action === "login" ? "" : action === "settings" ? "numbering" : inv.number,
      kind: about ? "trade.invoice" : "",
      doc_id: about ? inv.id : "",
      device: pick(r, ["Chrome · Windows", "Desktop · Windows", "Android · Redmi"]),
    };
  });

  const cheques: Cheque[] = Array.from({ length: 10 }, (_, n) => {
    const received = n < 7;
    const party = received ? pick(r, customers) : pick(r, suppliers);
    const due = addDays(today, between(r, -10, 45));
    const status: Cheque["status"] = received
      ? pick(r, ["on_hand", "on_hand", "deposited", "cleared", "bounced"])
      : pick(r, ["issued", "issued", "paid"]);
    return {
      id: `chq-${n + 1}`,
      number: String(between(r, 100000, 999999)),
      bank: pick(r, ["بانک کوردستان", "بانک تجارت اربیل", "بانک رافدین", "بانک بغداد"]),
      party_name: party.name,
      amount: iqd(round(BigInt(between(r, 500, 9000)) * 1000n, 50000n)),
      due_date: iso(due),
      direction: received ? "received" : "issued",
      status,
      endorsed_to: "",
    };
  });

  const settings: Settings = {
    print: {
      paper: "A4",
      copies: 1,
      auto_print: false,
      auto_print_invoices: true,
      auto_print_receipts: true,
      show_balance: false,
      show_notes: true,
      show_reference: true,
      show_signatures: true,
      show_tax_id: true,
      header_note: "",
      footer_note: "",
      lock: "",
    },
    company: {
      name: "گالری طلا و جواهر آرین",
      legal_name: "شرکت آرین زر",
      tax_id: "IQ-4400-1891",
      phone: "0750 445 1290",
      address: "بازار قیصریه، طبقه همکف، پلاک ۲۴",
      city: "اربیل",
    },
    profile: {
      preset: "krg",
      currency: "IQD",
      second_currency: "USD",
      calendar: "gregorian",
      weight_unit: "gram",
      mithqal_grams: decStr("5"),
      rounding_minor: intStr("250"),
      tax_rate_pct: decStr("0"),
    },
    numbering: [
      { doc_type: "sale", prefix: "S-", next: intStr(String((counters.sale ?? 0) + 1)), padding: 4 },
      { doc_type: "purchase", prefix: "P-", next: intStr(String((counters.purchase ?? 0) + 1)), padding: 4 },
      { doc_type: "receipt", prefix: "R-", next: intStr(String((counters.receipt ?? 0) + 1)), padding: 4 },
      { doc_type: "payment", prefix: "PY-", next: intStr(String((counters.payment ?? 0) + 1)), padding: 4 },
      { doc_type: "journal", prefix: "J-", next: intStr(String((counters.journal ?? 0) + 1)), padding: 4 },
    ],
    roles: [
      { id: "owner", name: "owner", permissions: ["all"] },
      { id: "manager", name: "manager", permissions: ["sell", "buy", "money", "reports", "approve", "stock"] },
      { id: "cashier", name: "cashier", permissions: ["sell", "money"] },
      { id: "accountant", name: "accountant", permissions: ["money", "reports", "journal", "close"] },
    ],
    users: [
      {
        id: "u-1",
        name: "سامان رحیمی",
        username: "saman",
        role_id: "owner",
        roles: ["owner"],
        active: true,
        last_login: ts(0, 8, 2),
      },
      {
        id: "u-2",
        name: "هیوا کریم",
        username: "hiwa",
        role_id: "cashier",
        roles: ["trade.manager", "money.viewer"],
        active: true,
        last_login: ts(0, 9, 11),
      },
      {
        id: "u-3",
        name: "نگار احمدی",
        username: "negar",
        role_id: "accountant",
        roles: ["ledger.accountant"],
        active: true,
        last_login: ts(1, 16, 40),
      },
      {
        id: "u-4",
        name: "دانا سلیم",
        username: "dana",
        role_id: "manager",
        roles: ["trade.manager", "stock.manager"],
        active: false,
        last_login: ts(34, 12, 0),
      },
    ],
    devices: [
      { id: "d-1", name: "Chrome · Windows", platform: "web", last_seen: ts(0, 12, 0), current: true },
      { id: "d-2", name: "Counter PC", platform: "desktop", last_seen: ts(0, 11, 45), current: false },
      { id: "d-3", name: "Redmi Note 14", platform: "android", last_seen: ts(2, 19, 10), current: false },
    ],
    rates: [],
    backup: {
      last_backup: ts(0, 3, 0),
      auto: true,
      keep_days: 30,
      keep_count: 7,
      interval_hours: 24,
      folder: "~/Sarbast/backups",
      files: [{ name: `sarbast-backup-${ts(0, 3, 0).slice(0, 10)}.ndjson`, bytes: 48_200, at: ts(0, 3, 0) }],
    },
    attachments: { max_mb: 10, max_files: 10 },
  };

  const periods = Array.from({ length: 6 }, (_, n) => {
    const d = new Date(today.getFullYear(), today.getMonth() - n, 1);
    return { month: iso(d), status: n === 0 ? ("open" as const) : n === 1 ? ("closed" as const) : ("locked" as const) };
  });

  // ---- Gold ----
  const base24 = 145_000n;
  const purity: Record<Karat, bigint> = { 24: 1000n, 22: 916n, 21: 875n, 18: 750n };
  const rates: KaratRate[] = ([24, 22, 21, 18] as Karat[]).map((karat) => {
    const sell = round((base24 * purity[karat]) / 1000n, 250n);
    return { karat, sell: iqd(sell), buy: iqd(round((sell * 97n) / 100n, 250n)) };
  });
  const history = Array.from({ length: 30 }, (_, n) => {
    const wobble = BigInt(Math.round(Math.sin(n / 3) * 1800 + n * 60));
    return {
      date: iso(addDays(today, n - 29)),
      sell_21: round(127_000n - 1500n + wobble, 250n),
      buy_21: round(((127_000n - 1500n + wobble) * 97n) / 100n, 250n),
      ounce: 465_000n + BigInt(Math.round(Math.sin(n / 4) * 6000 + n * 150)),
    };
  });
  const goldNames = [
    ["النگو طرح ونیزی", "النگو"],
    ["گردنبند زنجیری", "گردنبند"],
    ["انگشتر زنانه نگین‌دار", "انگشتر"],
    ["گوشواره آویز", "گوشواره"],
    ["سرویس عروس", "سرویس"],
    ["دستبند کارتیه", "دستبند"],
    ["پلاک اسم", "آویز"],
    ["سکه یادبود", "سکه"],
  ] as const;
  const tags: GoldTag[] = Array.from({ length: 36 }, (_, n) => {
    const [name, category] = pick(r, goldNames);
    const karat: Karat = category === "سکه" ? 24 : pick(r, [21, 21, 21, 18, 22] as Karat[]);
    const grams = category === "سرویس" ? between(r, 25000, 60000) : between(r, 1800, 14000);
    const status: GoldTag["status"] = n < 26 ? "in_stock" : n < 31 ? "sold" : n < 34 ? "consigned_out" : "consigned_in";
    return {
      id: `tag-${n + 1}`,
      tag: `G${pad(2401 + n, 5)}`,
      name,
      category,
      karat,
      weight: decStr(`${Math.floor(grams / 1000)}.${pad(grams % 1000, 3)}`),
      wage_mode: category === "سرویس" ? "fixed" : "per_gram",
      wage: iqd(category === "سرویس" ? 350_000 : pick(r, [8_000, 10_000, 12_000, 15_000])),
      stone: iqd(category === "انگشتر" ? 45_000 : 0),
      status,
    };
  });
  const goldParties = parties.filter((p) => p.kind !== "supplier").slice(0, 5);
  const unfixed: UnfixedPosition[] = goldParties.map((p, n) => ({
    party_id: p.id,
    party_name: p.name,
    grams_21: decStr(`${n % 2 === 0 ? "" : "-"}${between(r, 3, 60)}.${pad(between(r, 0, 999), 3)}`),
    since: iso(addDays(today, -between(r, 2, 40))),
  }));
  const fixings: Fixing[] = Array.from({ length: 8 }, (_, n) => {
    const party = pick(r, goldParties);
    const grams = BigInt(between(r, 5000, 40000));
    const rate = history[29 - n * 3]?.sell_21 ?? 127_000n;
    return {
      id: `fx-${n + 1}`,
      date: iso(addDays(today, -n * 3)),
      party_name: party.name,
      grams_21: decStr(`${grams / 1000n}.${pad(Number(grams % 1000n), 3)}`),
      rate: iqd(rate),
      amount: iqd((grams * rate) / 1000n),
    };
  });
  const consignments: Consignment[] = Array.from({ length: 6 }, (_, n) => ({
    id: `cs-${n + 1}`,
    date: iso(addDays(today, -between(r, 1, 30))),
    party_name: n < 3 ? pick(r, ["زرگری برادران نوری", "کارگاه ساخت زرین"]) : pick(r, goldParties).name,
    direction: n < 3 ? "in" : "out",
    pieces: between(r, 2, 14),
    weight: decStr(`${between(r, 12, 140)}.${pad(between(r, 0, 999), 3)}`),
    status: pick(r, ["open", "open", "returned", "settled"]),
  }));
  const wholesalers: Wholesaler[] = [
    ["بنکداری زر اربیل", "اربیل"],
    ["بنکداری آلتون", "سلیمانیه"],
    ["بنکداری کوردستان گولد", "دهوک"],
    ["بنکداری نوین", "کرکوک"],
  ].map(([name, city], n) => ({
    id: `w-${n + 1}`,
    name: name ?? "",
    city: city ?? "",
    gold_21: decStr(`${n % 2 ? "-" : ""}${between(r, 40, 900)}.${pad(between(r, 0, 999), 3)}`),
    cash: iqd(round(BigInt(between(r, -30000, 60000)) * 1000n, 250000n)),
    last_tx: iso(addDays(today, -between(r, 0, 12))),
  }));

  return {
    now,
    companyName: settings.company.name,
    // the demo company is a gold shop: its edition is fixed to gold, as if chosen at first setup
    editionProfile: "gold",
    goldEnabled: true,
    pin: "1234",
    businessDate,
    parties,
    items,
    moves: moves.reverse(),
    warehouses: [
      {
        id: "wh-1",
        code: "MAIN",
        name: "Main warehouse",
        address: "",
        is_default: true,
        active: true,
        items: 0,
        value: iqd(0),
      },
    ],
    levels: new Map(),
    transfers: [],
    stockCounts: [],
    invoices,
    payments,
    moneyAccounts,
    banks,
    currencies,
    accounts,
    journals: [],
    inbox,
    audit,
    settings,
    cheques,
    instalments: [],
    transferRequests: [],
    matches: new Map(),
    periods,
    counted: new Map(),
    counters,
    gold: {
      rates,
      metalRates: [],
      history,
      tags,
      unfixed,
      fixings,
      consignments,
      wholesalers,
      tagProfit: Array.from({ length: 5 }, (_, n) => {
        const piece = tags[n] as GoldTag;
        const metal = BigInt(between(r, 300, 900)) * 1000n;
        const wage = BigInt(between(r, 20, 60)) * 1000n;
        return {
          date: iso(addDays(today, -n)),
          number: `GS-${900 - n}`,
          tag: piece.tag,
          name: piece.name,
          weight: piece.weight,
          metal: iqd(metal),
          wage: iqd(wage),
          stone: iqd(0n),
          discount: iqd(0n),
          margin: iqd(wage),
        };
      }),
      partyBalances: goldParties.slice(0, 3).map((p, n) => ({
        party: p.name,
        group: "",
        city: "",
        gold: "12.500",
        gold_side: n === 1 ? "we_owe" : "owes_us",
        silver: "0",
        silver_side: "settled",
        platinum: "0",
        platinum_side: "settled",
        money: iqd(250_000),
        money_side: n === 2 ? "we_owe" : "owes_us",
      })),
      melted: ["assay_waiting", "assayed", "gold_in", "trade_in"].map((kind, n) => ({
        date: iso(addDays(today, -n)),
        number: `AS-${40 - n}`,
        party: goldParties[n % goldParties.length]?.name ?? "",
        kind,
        weight: "12.500",
        purity: "750",
        fine: "9.375",
      })),
      settings: {
        karats: [24, 22, 21, 18],
        default_wage_mode: "per_gram",
        ref_karat: 21,
        default_deduction_pct: decStr("3"),
        rate_source: "manual",
        show_customer_display: true,
        scale_only_weight: false,
        made_goods: {
          add_gold_pct_to_weight: false,
          charge_by_count: false,
          round_amount: false,
          has_stones: false,
          stone_not_in_total: false,
          multiply_weight_by_count: false,
          has_code: false,
          show_stock_under_name: false,
          show_last_documents: false,
          force_count: false,
          default_tax_pct: decStr("0"),
          default_profit_pct: decStr("0"),
          auto_discount_pct: decStr("0"),
        },
      },
      soldToday: { weight: "38.420", amount: 5_412_500n },
    },
  };
}

export function nextNumber(store: Store, kind: string, prefix: string): string {
  store.counters[kind] = (store.counters[kind] ?? 0) + 1;
  return `${prefix}${store.counters[kind]}`;
}

export function today(store: Store): IsoDate {
  return isoDate(store.businessDate);
}

/** The mock company's edition profile; undefined until one is chosen (the old gold flag still counts). */
export function editionOf(store: Store): "general" | "inventory" | "gold" | undefined {
  if (store.editionProfile) return store.editionProfile;
  return store.goldEnabled === undefined ? undefined : store.goldEnabled ? "gold" : "general";
}
