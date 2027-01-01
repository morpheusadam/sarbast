/**
 * A made-up household goods and tools shop: the sample data of the Sales & Inventory edition. It is a list of
 * ordinary capability calls, the same every time and dated relative to today, so the mock and a real sample company
 * are filled the same way. Every name and number is invented.
 */

export interface DemoCall {
  id: string;
  input: Record<string, unknown>;
}

/** Each step is one call; the caller sends back its result with `next`. */
export type DemoRun = Generator<DemoCall, void, unknown>;

/** Base units for one dollar, roughly; only to make the prices look right in each currency. */
const PER_DOLLAR: Record<string, number> = { IRT: 60_000, IRR: 600_000, IQD: 1310, TRY: 32 };

// category, then name|price in cents|how many are sold at most|unit
const GOODS: readonly [string, readonly string[]][] = [
  [
    "آشپزخانه",
    [
      "قابلمه استیل ۲۴|2400|2",
      "تابه نچسب ۲۸|1500|3",
      "کتری گازی|1100|2",
      "قوری پیرکس|700|3",
      "سرویس قاشق و چنگال|3200|1",
      "چاقوی آشپزخانه|500|4",
      "تخته برش|400|3",
      "آبکش استیل|600|3",
      "زودپز ۶ لیتری|4800|1",
      "فلاسک چای|1300|2",
      "لیوان شیشه‌ای|90|12",
      "بشقاب ملامین|150|12",
    ],
  ],
  [
    "نظافت",
    [
      "جارو دسته‌بلند|450|3",
      "تی نخی|600|2",
      "سطل ۱۵ لیتری|350|3",
      "خاک‌انداز|150|4",
      "دستکش آشپزخانه|100|6",
      "اسفنج ظرف‌شویی|40|10",
      "برس فرش|300|2",
      "سطل زباله پدالی|1200|2",
      "دستمال میکروفایبر|120|8",
      "رخت‌آویز|1800|1",
    ],
  ],
  [
    "ابزار دستی",
    [
      "چکش|600|2",
      "پیچ‌گوشتی دوسو|200|4",
      "انبردست|550|2",
      "آچار فرانسه|900|2",
      "متر ۵ متری|300|3",
      "اره دستی|700|2",
      "کاتر|120|6",
      "جعبه ابزار|1600|1",
      "سری آچار بکس|3800|1",
      "تراز بنایی|500|2",
      "قفل آویز|250|4",
      "کمچه|350|3",
    ],
  ],
  [
    "ابزار برقی",
    [
      "دریل چکشی|5500|1",
      "فرز کوچک|4200|1",
      "پیچ‌گوشتی شارژی|3000|1",
      "اره عمودبر|4600|1",
      "سشوار صنعتی|2500|1",
      "هویه برقی|600|2",
      "مته بتن|180|6",
      "صفحه سنگ فرز|80|15",
    ],
  ],
  [
    "برق و روشنایی",
    [
      "لامپ LED ۱۲ وات|130|10",
      "لامپ LED ۲۰ وات|220|8",
      "سه‌راهی برق|450|3",
      "سیم سیار ۵ متری|800|2",
      "کلید و پریز|170|8",
      "چراغ‌قوه|500|3",
      "باتری قلمی|60|16",
      "چسب برق|40|10",
      "پنکه رومیزی|2200|1",
      "فیوز مینیاتوری|300|4",
    ],
  ],
  [
    "لوله و اتصالات",
    [
      "شیر آب اهرمی|2100|2",
      "شیلنگ ۱۰ متری|900|2",
      "نوار تفلون|30|15",
      "زانویی پلیکا|50|12",
      "سیفون روشویی|400|3",
      "دوش حمام|1400|2",
      "چسب آکواریوم|220|5",
      "بست فلزی|60|20",
    ],
  ],
];

const CUSTOMERS = [
  "رضا کریمی",
  "مریم احمدی",
  "حسین مرادی",
  "زهرا رحیمی",
  "علی حسینی",
  "فاطمه کاظمی",
  "مهدی صادقی",
  "نرگس یوسفی",
  "امیر قاسمی",
  "سارا محمدی",
  "کاوه رستمی",
  "هیوا امینی",
  "شیلان فتحی",
  "آرام نادری",
  "پیمان سلیمی",
  "لیلا عزیزی",
  "بهنام شریفی",
  "گلاله حیدری",
  "سیروان ولدی",
  "نادیا فرجی",
  "تعمیرگاه برادران",
  "ساختمان‌سازی افق",
  "رستوران باغچه",
  "هتل کوهستان",
  "مدرسه دانش",
  "کافه نسیم",
  "دفتر مهندسی سازه",
  "خدمات نظافتی پاک",
  "نانوایی محله",
  "مجتمع مسکونی بهار",
];

const SUPPLIERS = [
  "پخش لوازم خانگی البرز",
  "بازرگانی ابزار سهند",
  "شرکت روشنایی سپید",
  "تولیدی ظروف زاگرس",
  "پخش لوله آبیدر",
  "واردات ابزار کارون",
  "تولیدی شوینده شبنم",
  "عمده‌فروشی کالای شهر",
  "پخش برق دماوند",
  "کارگاه جعبه‌سازی راد",
];

/**
 * The calls that write a document. The server replays them by their key, so they must be made every time, in the
 * same order; everything else is looked up first and made only when it is missing.
 */
const DOCUMENTS: ReadonlySet<string> = new Set([
  "core.opening.post",
  "core.invoice.save",
  "core.money.save",
  "core.expense.save",
]);

/**
 * Runs the sample shop against a server. After a closed tab or a failed call, running it again with the same
 * `today` and `key` finishes the job: nothing is made twice.
 */
export async function runShopDemo(
  run: DemoRun,
  key: string,
  call: (id: string, input: Record<string, unknown>, idempotencyKey: string) => Promise<unknown>,
  onStep?: (done: number) => void,
): Promise<void> {
  let sent: unknown;
  let documents = 0;
  let done = 0;
  for (let step = run.next(); !step.done; step = run.next(sent)) {
    const { id, input } = step.value;
    sent = await call(id, input, DOCUMENTS.has(id) ? `${key}:${++documents}` : crypto.randomUUID());
    onStep?.(++done);
  }
}

/** How many calls a fresh sample takes. */
export function shopDemoSteps(today: string, base: string, scale: number): number {
  const run = shopDemo(today, base, scale);
  let sent: unknown;
  let steps = 0;
  for (let step = run.next(); !step.done; step = run.next(sent)) {
    const { id } = step.value;
    sent = id.endsWith(".list") || id === "core.money.accounts" ? [] : { id: "" };
    steps += 1;
  }
  return steps;
}

const CASH_KEY = "cash";
const BANK_KEY = "bank";

/** A small seeded generator (mulberry32): the same shop every time. */
function random(seed: number) {
  let s = seed;
  return (below: number) => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4_294_967_296) * below);
  };
}

const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toJSON().slice(0, 10);

/** How many days back the sample shop's books begin. */
const OPENED = 182;
/** First day (MM-DD) of a fiscal year that holds all of them: lists show one year, and would be empty early in a new one. */
export const shopDemoYearStart = (today: string) => `${addDays(today, -OPENED).slice(5, 7)}-01`;
interface Good {
  id: string;
  price: bigint;
  cost: bigint;
  dollars: number;
  most: number;
}

export function* shopDemo(today: string, base: string, scale: number): DemoRun {
  const next = random(1405);
  const perDollar = PER_DOLLAR[base] ?? 1;
  const unit = 10 ** scale;
  const step = perDollar >= 1000 ? 500 : 1;
  // never rounded down to nothing: goods bought at no cost would show as all profit
  const money = (cents: number) => BigInt(Math.max(1, Math.round((cents * perDollar) / 100 / step)) * step * unit);
  const day = (ago: number) => addDays(today, -ago);
  const made = function* (id: string, input: Record<string, unknown>): Generator<DemoCall, { id: string }, unknown> {
    return (yield { id, input }) as { id: string };
  };

  if (base !== "USD") yield { id: "core.rate.set", input: { code: "USD", rate: String(perDollar), date: day(0) } };

  const houses = (yield { id: "core.warehouse.list", input: {} }) as {
    id: string;
    name: string;
    is_default: boolean;
  }[];
  const shop = (houses.find((w) => w.is_default) ?? houses[0])?.id ?? "";
  const house = function* (name: string) {
    return houses.find((w) => w.name === name)?.id ?? (yield* made("core.warehouse.save", { name, address: "" })).id;
  };
  const back = yield* house("انبار پشتی");
  const depot = yield* house("انبار شهرک");

  const goods: Good[] = [];
  const stocked = new Map(
    ((yield { id: "core.item.list", input: {} }) as { id: string; code: string }[]).map((i) => [i.code, i.id]),
  );
  let code = 100;
  for (const [category, rows] of GOODS) {
    for (const row of rows) {
      const [name = "", cents = "0", most = "1"] = row.split("|");
      const price = money(Number(cents));
      const cost = money(Math.round(Number(cents) * (0.68 + next(12) / 100)));
      code += 1;
      const id =
        stocked.get(String(code)) ??
        (yield* made("core.item.create", {
          name,
          code: String(code),
          category,
          unit: "piece",
          price_minor: String(price),
          cost_minor: String(cost),
          reorder_level: goods.length % 9 === 4 ? "5" : "3",
          barcode: `200000${code}`,
        })).id;
      goods.push({ id, price, cost, dollars: Number(cents), most: Number(most) });
    }
  }

  const known = new Map(
    ((yield { id: "core.party.list", input: { kind: "all" } }) as { id: string; phone: string }[]).map((p) => [
      p.phone,
      p.id,
    ]),
  );
  const party = function* (name: string, kind: "customer" | "supplier", n: number) {
    const phone = `0935000${String(n).padStart(4, "0")}`;
    const had = known.get(phone);
    if (had) return had;
    const { id } = yield* made("core.party.create", {
      name,
      kind,
      phone,
      city: "",
      credit_limit_minor: null,
      tax_id: "",
      address: "",
      notes: "",
    });
    return id;
  };
  const customers: string[] = [];
  for (const [n, name] of CUSTOMERS.entries()) customers.push(yield* party(name, "customer", n + 1));
  const suppliers: string[] = [];
  for (const [n, name] of SUPPLIERS.entries()) suppliers.push(yield* party(name, "supplier", n + 101));

  const accounts = (yield { id: "core.money.accounts", input: {} }) as {
    id: string;
    kind: string;
    balance: { unit: string };
  }[];
  const account = (kind: string) => accounts.find((a) => a.kind === kind && a.balance.unit === base)?.id ?? "";
  // a new company has a cash box only
  const bank =
    account("bank") ||
    (yield* made("core.money.account_save", { name: "بانک", kind: "bank", account_no: "", active: true })).id;
  const money_of = { [CASH_KEY]: account("cash"), [BANK_KEY]: bank };
  yield {
    id: "core.opening.post",
    input: {
      date: day(OPENED),
      memo: "سرمایه‌ی اول کار",
      kind: "capital_in",
      lines: [
        { account_id: money_of.cash, amount_minor: String(money(300_000)) },
        { account_id: money_of.bank, amount_minor: String(money(4_000_000)) },
      ],
    },
  };

  const invoice = function* (
    kind: "sale" | "purchase",
    who: string,
    ago: number,
    due: number,
    lines: { good: Good; qty: number }[],
    extra: Record<string, unknown> = {},
  ) {
    const total = lines.reduce((s, l) => s + BigInt(l.qty) * (kind === "sale" ? l.good.price : l.good.cost), 0n);
    const { id } = yield* made("core.invoice.save", {
      kind,
      party_id: who,
      date: day(ago),
      due_date: addDays(day(ago), due),
      warehouse_id: shop,
      notes: "",
      post: true,
      over_limit_ok: true,
      lines: lines.map((l) => ({
        item_id: l.good.id,
        qty: String(l.qty),
        unit_price_minor: String(kind === "sale" ? l.good.price : l.good.cost),
        discount_minor: "0",
      })),
      ...extra,
    });
    return { id, total };
  };
  const settle = function* (
    kind: "receipt" | "payment",
    who: string,
    invoiceId: string | null,
    ago: number,
    amount: bigint,
    method: "cash" | "card" | "transfer" | "cheque",
    cheque: Record<string, unknown> = {},
  ) {
    yield {
      id: "core.money.save",
      input: {
        kind,
        party_id: who,
        account_id: method === "cash" ? money_of.cash : money_of.bank,
        date: day(ago),
        amount_minor: String(amount),
        method,
        reference: "",
        invoice_id: invoiceId,
        ...cheque,
      },
    };
  };

  // every ninth good ends nearly sold out, so the home has something to warn about
  const low = (i: number) => i % 9 === 4;
  // the sales are drawn first: one or two a day, a little busier lately
  const sales: { ago: number; who: string; how: number; late: number; lines: { good: Good; qty: number }[] }[] = [];
  const sold = new Map<Good, number>();
  for (let ago = 180; ago >= 0; ago--) {
    for (let n = 1 + (next(10) < (ago < 60 ? 5 : 3) ? 1 : 0); n > 0; n--) {
      const who = customers[next(customers.length)] ?? "";
      const picked = new Set<number>();
      const count = 1 + next(3);
      while (picked.size < count) picked.add(next(goods.length));
      const lines = [...picked].map((i) => {
        const good = goods[i] as Good;
        const qty = 1 + next(good.most);
        sold.set(good, (sold.get(good) ?? 0) + qty);
        return { good, qty };
      });
      sales.push({ ago, who, how: next(100), late: 20 + next(25), lines });
    }
  }

  // the stock the shop opened with, in the three warehouses
  for (const [n, warehouse] of [shop, back, depot].entries()) {
    const lines = goods
      .map((good, i) => ({ good, i }))
      .filter(({ i }) => n === 0 || (i % 3 === n && !low(i)))
      .map(({ good, i }) => ({
        good,
        qty: n > 0 ? good.most * (4 + (i % 4)) : low(i) ? (sold.get(good) ?? 0) + 2 : good.most * 22 + 6,
      }));
    const bought = yield* invoice("purchase", suppliers[n] ?? "", 181, 30, lines, { warehouse_id: warehouse });
    yield* settle("payment", suppliers[n] ?? "", bought.id, 160, bought.total, "transfer");
  }

  for (let ago = 180; ago >= 0; ago--) {
    // a restock every fortnight; the latest ones are still to be paid
    if (ago % 14 === 3) {
      const who = suppliers[next(suppliers.length)] ?? "";
      const lines = Array.from({ length: 6 }, (_, i) => (ago + i * 11) % goods.length)
        .filter((i) => !low(i))
        .map((i) => ({ good: goods[i] as Good, qty: (goods[i] as Good).most * 6 }));
      const bought = yield* invoice("purchase", who, ago, 21, lines);
      if (ago > 30) yield* settle("payment", who, bought.id, ago - 12, bought.total, "transfer");
      else if (ago === 17)
        yield* settle("payment", who, bought.id, ago, bought.total, "cheque", {
          cheque_due_date: addDays(today, 6),
          cheque_bank: "بانک نمونه",
        });
    }
    for (const { who, how, late, lines } of sales.filter((x) => x.ago === ago)) {
      const sold = yield* invoice("sale", who, ago, 15, lines);
      if (how < 45) yield* settle("receipt", who, sold.id, ago, sold.total, "cash");
      else if (how < 72) yield* settle("receipt", who, sold.id, ago, sold.total, "card");
      else if (how < 82) yield* settle("receipt", who, sold.id, ago, sold.total / 2n, "transfer");
      else if (how < 90)
        yield* settle("receipt", who, sold.id, ago, sold.total, "cheque", {
          cheque_due_date: addDays(day(ago), late),
          cheque_bank: "بانک نمونه",
        });
      // the rest is on account; old ones were paid later
      else if (ago > 50) yield* settle("receipt", who, sold.id, ago - 20, sold.total, "cash");
    }
    if (ago % 30 === 2) {
      for (const [reason, cents] of [
        ["اجاره‌ی مغازه", 4_000],
        ["حقوق شاگرد", 3_000],
        ["برق و آب", 1_000],
        ["کرایه‌ی بار", 1_500],
      ] as const) {
        yield {
          id: "core.expense.save",
          input: {
            kind: "expense",
            reason,
            account_id: money_of.cash,
            amount_minor: String(money(cents + next(20) * 20)),
            date: day(ago),
          },
        };
      }
    }
  }

  // two purchases from abroad, kept in dollars
  if (base !== "USD") {
    for (const ago of [40, 9]) {
      const good = goods[ago === 40 ? 34 : 35] as Good;
      yield {
        id: "core.invoice.save",
        input: {
          kind: "purchase",
          party_id: suppliers[5],
          date: day(ago),
          due_date: addDays(day(ago), 45),
          warehouse_id: shop,
          notes: "",
          post: true,
          doc_unit: "USD",
          rate: String(perDollar),
          owed_in_doc: true,
          lines: [
            {
              item_id: good.id,
              qty: "5",
              unit_price_minor: String(Math.round(good.dollars * 0.7)),
              discount_minor: "0",
            },
          ],
        },
      };
    }
  }
}
