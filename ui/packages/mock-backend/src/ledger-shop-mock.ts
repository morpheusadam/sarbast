import {
  type CoreCapabilityTable,
  decMul,
  intStr,
  isoDate,
  type Invoice,
  type JournalDraft,
  type LedgerLine,
  type ReportCell,
  type ReportColumn,
  type ReportResult,
} from "@sarbast/client-core";
import type { Store } from "./store";
import { big, iqd } from "./util";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
type Base = { [K in keyof CoreCapabilityTable]?: (input: CoreCapabilityTable[K]["input"]) => Out<K> };
type Fail = (code: string, path?: string) => never;
type Convert = (minor: bigint, unit: string, rate: string, base: string) => bigint;
type Row = Record<string, ReportCell>;
type Col = [string, ReportColumn["kind"], string?];

const columns = (cols: Col[]): ReportColumn[] => cols.map(([key, kind, label]) => ({ key, kind, label: label ?? key }));
const sum = <T>(list: readonly T[], value: (x: T) => bigint) => list.reduce((s, x) => s + value(x), 0n);
const pct = (part: bigint, whole: bigint) => (whole > 0n ? String(Number((part * 1000n) / whole) / 10) : "");

/** Adds up rows by key, keeping the order they first appear in. */
function grouped<T>(list: readonly T[], key: (x: T) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const x of list) out.set(key(x), [...(out.get(key(x)) ?? []), x]);
  return [...out];
}

/** Server-only parts of the shop's books: the reports, the paged ledger and saved journal drafts. */
export function ledgerShopHandlers(store: Store, base: Base, convert: Convert, fail: Fail, shop: boolean) {
  const call = <K extends keyof CoreCapabilityTable>(id: K, input: In<K>): Out<K> =>
    (base[id] as unknown as (input: In<K>) => Out<K>)(input);
  const drafts: JournalDraft[] = [];
  let drafted = 0;

  const posted = (from: string, to: string) =>
    store.invoices.filter((i) => i.status === "posted" && i.date >= from && i.date <= to);
  const net = (list: Invoice[], kind: "sale" | "purchase") =>
    sum(list, (i) => (i.kind === kind ? big(i.total) : i.kind === `${kind}_return` ? -big(i.total) : 0n));
  const linesOf = (list: Invoice[], kind: "sale" | "purchase") =>
    list.filter((i) => i.kind === kind).flatMap((i) => i.lines.map((l) => ({ ...l, invoice: i })));
  const spending = (from: string, to: string) =>
    call("core.expense.list", {}).filter(
      (e) => e.kind === "expense" && e.status === "posted" && e.date >= from && e.date <= to,
    );
  const itemOf = (id: string) => store.items.find((x) => x.id === id);

  function profit(from: string, to: string): Pick<ReportResult, "columns" | "rows" | "compared" | "cost_missing"> {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    const iso = (ms: number) => isoDate(new Date(ms).toISOString().slice(0, 10));
    const before = { to: iso(Date.parse(from) - 86_400_000), from: iso(Date.parse(from) - (days + 1) * 86_400_000) };
    const figures = (a: string, b: string) => {
      const docs = posted(a, b);
      const sales = net(docs, "sale");
      const cost = sum(linesOf(docs, "sale"), (l) => BigInt(decMul(l.qty, itemOf(l.item_id)?.cost.minor ?? "0", 0)));
      const paid = spending(a, b);
      return { docs, sales, cost, paid, spent: sum(paid, (p) => big(p.amount)), bought: net(docs, "purchase") };
    };
    const now = figures(from, to);
    const was = figures(before.from, before.to);
    const second = store.currencies.find((c) => c.code === "USD");
    const rate = "1450";
    const other = (amount: bigint): Row =>
      second ? { second: { minor: intStr(String((amount * 100n) / BigInt(rate))), unit: "USD" } } : {};
    const line = (name: string, amount: bigint, previous: bigint, style: string, open = ""): Row => ({
      name,
      amount: iqd(amount),
      pct: style === "info" ? "" : pct(amount, now.sales),
      previous: iqd(previous),
      ...other(amount),
      style,
      account_id: "",
      open,
    });
    const rows = [
      line("Net sales", now.sales, was.sales, "sum", "sales_by_item"),
      line(store.accounts.find((a) => a.code === "5100")?.name ?? "", now.cost, was.cost, "line"),
      line("Gross profit", now.sales - now.cost, was.sales - was.cost, "sum"),
      ...grouped(now.paid, (p) => p.account_name).map(([name, list]) =>
        line(
          name,
          sum(list, (p) => big(p.amount)),
          sum(
            was.paid.filter((p) => p.account_name === name),
            (p) => big(p.amount),
          ),
          "line",
          "expenses_by_category",
        ),
      ),
      line("Total expenses", now.spent, was.spent, "sum", "expenses_by_category"),
      line("Net profit", now.sales - now.cost - now.spent, was.sales - was.cost - was.spent, "total"),
      line("Goods bought in this period", now.bought, was.bought, "info", "purchases_by_supplier"),
    ];
    const cols: Col[] = [
      ["name", "text", "account"],
      ["amount", "money"],
      ["pct", "pct", "of_sales"],
      ["previous", "money"],
      ...(second ? [["second", "money", "second_currency"] as Col] : []),
    ];
    const cost_missing = linesOf(now.docs, "sale").filter((l) => !big(itemOf(l.item_id)?.cost ?? iqd(0))).length;
    return { columns: columns(cols), rows, compared: before, cost_missing };
  }

  /** `[columns, rows, summed keys]` of one report, or null when the plain mock answers it. */
  function table(id: string, from: string, to: string): [Col[], Row[], string[]] | null {
    const docs = posted(from, to);
    const sales = linesOf(docs, "sale");
    const invoiceRow = (i: Invoice) => ({ date: i.date, number: i.number, party: i.party_name, doc_id: i.id });
    const goods = (kind: "sale" | "purchase", key: (l: (typeof sales)[number]) => string) =>
      grouped(linesOf(docs, kind), key);
    const amounts = (list: typeof sales) => ({
      qty: String(list.reduce((s, l) => s + Number(l.qty), 0)),
      amount: sum(list, (l) => big(l.total)),
    });
    switch (id) {
      case "daybook": {
        const rows = [
          ...docs.map((i) => ({ ...invoiceRow(i), kind: i.kind, memo: "", amount: i.total, doc_type: i.kind })),
          ...store.payments
            .filter((p) => p.date >= from && p.date <= to)
            .map((p) => ({
              date: p.date,
              kind: p.kind,
              number: p.number,
              party: p.party_name,
              memo: "",
              amount: p.amount,
              doc_type: p.kind,
              doc_id: p.id,
            })),
          ...store.journals
            .filter((j) => j.date >= from && j.date <= to)
            .map((j) => ({
              date: j.date,
              kind: "journal",
              number: j.number,
              party: "",
              memo: j.memo,
              amount: iqd(j.total),
              doc_type: "journal",
              doc_id: j.id,
            })),
        ].sort((a, b) => a.date.localeCompare(b.date));
        const cols: Col[] = [
          ["date", "date"],
          ["kind", "enum"],
          ["number", "text"],
          ["party", "text"],
          ["memo", "text"],
          ["amount", "money"],
        ];
        return [cols, rows, ["amount"]];
      }
      case "account_balances": {
        const held = store.accounts.filter(
          (a) => !a.is_group && (a.type === "asset" || a.type === "liability") && big(a.balance) !== 0n,
        );
        // what the shop has less what it owes, as the server totals it
        const signed = (a: (typeof held)[number]) => (a.type === "asset" ? big(a.balance) : -big(a.balance));
        const money = (unit: string, v: bigint) => ({ unit, minor: intStr(String(v)) });
        const rows: Row[] = grouped(held, (a) => a.balance.unit).flatMap(([unit, list]) => [
          ...list.map((a) => ({
            currency: unit,
            name: a.name,
            kind: a.type,
            balance: a.balance,
            base: a.balance,
            account_id: a.id,
          })),
          {
            currency: unit,
            name: "",
            style: "sum",
            balance: money(unit, sum(list, signed)),
            base: money("IQD", sum(list, signed)),
          },
        ]);
        const cols: Col[] = [
          ["currency", "text"],
          ["name", "text", "account"],
          ["kind", "enum", "type"],
          ["balance", "money"],
          ["base", "money", "base_value"],
        ];
        return [cols, rows, []];
      }
      case "expenses_by_category": {
        const rows = grouped(spending(from, to), (p) => `${p.date.slice(0, 7)}|${p.account_name}`).map(
          ([key, list]) => ({
            month: `${key.slice(0, 7)}-01`,
            name: key.slice(8),
            amount: iqd(sum(list, (p) => big(p.amount))),
          }),
        );
        return [
          [
            ["month", "date"],
            ["name", "text", "account"],
            ["amount", "money"],
          ],
          rows,
          ["amount"],
        ];
      }
      case "purchases_by_supplier": {
        const rows = grouped(
          docs.filter((i) => i.kind === "purchase"),
          (i) => i.party_name,
        ).map(([name, list]) => ({
          name,
          count: String(list.length),
          amount: iqd(sum(list, (i) => big(i.total))),
          open: iqd(
            sum(list, (i) => {
              const back = docs.filter((r) => r.kind === "purchase_return" && r.return_of?.id === i.id);
              const owed = big(i.total) - big(i.paid) - sum(back, (r) => big(r.total) - big(r.paid));
              return owed > 0n ? owed : 0n;
            }),
          ),
        }));
        return [
          [
            ["name", "text", "party"],
            ["count", "qty"],
            ["amount", "money", "bought"],
            ["open", "money", "unpaid"],
          ],
          rows,
          ["amount", "open"],
        ];
      }
      case "purchases_by_item": {
        const rows = goods("purchase", (l) => l.item_name).map(([name, list]) => {
          const t = amounts(list);
          const avg = iqd(t.amount / BigInt(Math.max(1, Math.round(Number(t.qty)))));
          return { name, qty: t.qty, avg, amount: iqd(t.amount) };
        });
        return [
          [
            ["name", "text", "item"],
            ["qty", "qty"],
            ["avg", "money", "avg_buy"],
            ["amount", "money", "bought"],
          ],
          rows,
          ["amount"],
        ];
      }
      case "sales_by_category":
      case "sales_by_seller": {
        const by = id === "sales_by_category" ? "category" : "seller";
        const groups = goods("sale", (l) =>
          by === "category" ? (itemOf(l.item_id)?.category ?? "") : (l.seller_name ?? ""),
        );
        const whole = sum(sales, (l) => big(l.total));
        const rows = groups.map(([name, list]): Row => {
          const t = amounts(list);
          return by === "category"
            ? { name, qty: t.qty, amount: iqd(t.amount), share: pct(t.amount, whole) }
            : {
                name,
                count: String(new Set(list.map((l) => l.invoice.id)).size),
                returns: iqd(0n),
                amount: iqd(t.amount),
              };
        });
        return [
          by === "category"
            ? [
                ["name", "text", "category"],
                ["qty", "qty"],
                ["amount", "money", "sold"],
                ["share", "pct"],
              ]
            : [
                ["name", "text", "seller"],
                ["count", "qty"],
                ["returns", "money"],
                ["amount", "money", "sold"],
              ],
          rows,
          by === "category" ? ["amount"] : ["returns", "amount"],
        ];
      }
      case "sales_by_hour":
      case "sales_by_weekday": {
        const hour = id === "sales_by_hour";
        const list = docs.filter((i) => i.kind === "sale");
        const rows = grouped(list, (i) =>
          // the mock keeps no time of sale: every one is put at noon
          hour ? "12:00" : `weekday_${(new Date(i.date).getUTCDay() + 1) % 7}`,
        )
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, l]) => ({
            name: key,
            count: String(l.length),
            amount: iqd(sum(l, (i) => big(i.total))),
          }));
        return [
          [
            ["name", hour ? "text" : "enum", hour ? "hour" : "weekday"],
            ["count", "qty"],
            ["amount", "money", "sold"],
          ],
          rows,
          ["amount"],
        ];
      }
      case "unpaid_invoices": {
        const rows = store.invoices
          .filter((i) => i.status === "posted" && i.kind === "sale" && i.date <= to && big(i.total) > big(i.paid))
          .map((i) => ({
            ...invoiceRow(i),
            due: i.due_date ?? "",
            total: i.total,
            paid: i.paid,
            left: iqd(big(i.total) - big(i.paid)),
            owes: iqd(
              sum(
                store.invoices.filter(
                  (o) => o.status === "posted" && o.kind === "sale" && o.party_name === i.party_name,
                ),
                (o) => big(o.total) - big(o.paid),
              ),
            ),
            doc_type: i.kind,
          }));
        return [
          [
            ["date", "date"],
            ["number", "text"],
            ["party", "text"],
            ["due", "date", "due_date"],
            ["total", "money"],
            ["paid", "money"],
            ["left", "money", "unpaid"],
            ["owes", "money", "owes_total"],
          ],
          rows,
          ["total", "paid", "left"],
        ];
      }
      case "discounts_given": {
        const rows = docs
          .filter((i) => i.kind === "sale" && big(i.discount) > 0n)
          .map((i) => ({
            ...invoiceRow(i),
            gross: iqd(big(i.total) + big(i.discount)),
            discount: i.discount,
            total: i.total,
            doc_type: i.kind,
          }));
        return [
          [
            ["date", "date"],
            ["number", "text"],
            ["party", "text"],
            ["gross", "money", "before_discount"],
            ["discount", "money"],
            ["total", "money"],
          ],
          rows,
          ["gross", "discount", "total"],
        ];
      }
      case "returns": {
        const rows = docs
          .filter((i) => i.kind.endsWith("_return"))
          .map((i) => ({ ...invoiceRow(i), kind: i.kind, total: i.total, doc_type: i.kind }));
        return [
          [
            ["date", "date"],
            ["kind", "enum"],
            ["number", "text"],
            ["party", "text"],
            ["total", "money", "amount"],
          ],
          rows,
          ["total"],
        ];
      }
      case "sold_without_cost": {
        const rows = sales
          .filter((l) => !big(itemOf(l.item_id)?.cost ?? iqd(0)))
          .map((l) => ({
            ...invoiceRow(l.invoice),
            name: l.item_name,
            qty: l.qty,
            amount: l.total,
            doc_type: l.invoice.kind,
          }));
        return [
          [
            ["date", "date"],
            ["number", "text"],
            ["name", "text", "item"],
            ["qty", "qty"],
            ["amount", "money", "sold"],
          ],
          rows,
          ["amount"],
        ];
      }
      default:
        return null;
    }
  }

  function report(input: In<"core.report.run">): ReportResult {
    const { id, from, to } = input;
    const head = { id, from, to, totals: null, chart: null };
    if (id === "profit_loss") return { ...head, ...profit(from, to) };
    const found = table(id, from, to);
    if (!found) return call("core.report.run", input);
    const [cols, rows, summed] = found;
    const totals = Object.fromEntries(
      summed.map((key) => [key, iqd(sum(rows, (r) => big((r[key] ?? iqd(0)) as ReturnType<typeof iqd>)))]),
    );
    if (id === "account_balances") {
      const net = sum(
        rows.filter((r) => r.kind),
        (r) => (r.kind === "asset" ? 1n : -1n) * big((r.base as ReturnType<typeof iqd>) ?? iqd(0)),
      );
      totals.base = iqd(net);
    }
    return {
      ...head,
      ...(id === "unpaid_invoices" ? { as_of: true } : {}),
      columns: columns(cols),
      rows,
      totals: rows.length ? totals : null,
      chart: id === "expenses_by_category" ? { kind: "bar", label_key: "name", value_key: "amount" } : null,
    };
  }

  function page(input: In<"core.ledger.page">): Out<"core.ledger.page"> {
    const all: LedgerLine[] = call("core.ledger.get", { account_id: input.account_id });
    const from = input.from ?? "";
    const to = input.to ?? "9999-12-31";
    const lines = all.filter((l) => l.memo !== "opening");
    const inside = lines.filter((l) => l.date >= from && l.date <= to);
    const last = lines.filter((l) => l.date < from).at(-1) ?? all.find((l) => l.memo === "opening");
    const opening = last?.balance ?? iqd(0);
    const word = input.search?.trim().toLowerCase() ?? "";
    const found = inside.filter((l) => !word || `${l.doc_no} ${l.memo}`.toLowerCase().includes(word));
    const limit = input.limit ?? 100;
    const skip = input.offset ?? 0;
    const end = input.latest ? Math.max(0, found.length - skip) : Math.min(found.length, skip + limit);
    const offset = input.latest ? Math.max(0, end - limit) : skip;
    return {
      rows: found.slice(offset, end).map((l, n) => ({
        ...l,
        id: `${l.doc_no}:${offset + n}`,
        doc_id: store.invoices.find((i) => i.number === l.doc_no)?.id ?? "",
        party: "",
      })),
      total: found.length,
      opening,
      closing: inside.at(-1)?.balance ?? opening,
      debit: iqd(sum(inside, (l) => big(l.debit))),
      credit: iqd(sum(inside, (l) => big(l.credit))),
      holdings: [],
    };
  }

  const post = (input: In<"core.journal.post">) =>
    call("core.journal.post", {
      ...input,
      // the plain mock keeps one currency: foreign lines go in at their value in it
      lines: input.lines.map((l) => {
        if (!l.unit) return l;
        if (!l.rate) return fail("fx.no_rate", "lines");
        const value = (minor: string) => String(convert(BigInt(minor), l.unit ?? "", l.rate ?? "1", "IQD"));
        const own = l.base_minor;
        const debit = intStr(l.debit_minor === "0" ? "0" : (own ?? value(l.debit_minor)));
        const credit = intStr(l.credit_minor === "0" ? "0" : (own ?? value(l.credit_minor)));
        return { ...l, debit_minor: debit, credit_minor: credit };
      }),
    });

  const find = (id: string) => drafts.find((d) => d.id === id) ?? fail("not_found", "id");
  const drop = (id: string) => drafts.splice(drafts.indexOf(find(id)), 1);

  return {
    // the other editions keep the plain mock's reports and posting
    ...(shop ? { "core.report.run": report, "core.journal.post": post } : {}),
    "core.ledger.page": page,
    "core.journal.draft_list": () => [...drafts].sort((a, b) => b.date.localeCompare(a.date)),
    "core.journal.draft_save": (input: In<"core.journal.draft_save">) => {
      const known = input.id ? find(input.id) : null;
      if (known && known.version !== input.version) fail("conflict", "version");
      const next: JournalDraft = {
        id: known?.id ?? `jd-${++drafted}`,
        version: (known?.version ?? 0) + 1,
        date: input.date,
        memo: input.memo ?? "",
        lines: input.lines,
        by: "admin",
      };
      if (known) drop(known.id);
      drafts.push(next);
      return { id: next.id, version: next.version };
    },
    "core.journal.draft_delete": ({ id }: In<"core.journal.draft_delete">) => {
      drop(id);
      return {};
    },
    "core.journal.draft_post": ({ id }: In<"core.journal.draft_post">) => {
      const d = find(id);
      const made = post({ date: d.date, memo: d.memo, lines: d.lines as In<"core.journal.post">["lines"] });
      drop(id);
      return made;
    },
  };
}
