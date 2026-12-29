import {
  type CoreCapabilityTable,
  decMul,
  type Invoice,
  isoDate,
  type Money,
  type ShopChequeSide,
  type ShopDashboard,
  type ShopDashboardInput,
  type ShopDebts,
} from "@sarbast/client-core";
import type { Store } from "./store";
import { today } from "./store";
import { big, iqd } from "./util";

type Base = { [K in keyof CoreCapabilityTable]?: (input: CoreCapabilityTable[K]["input"]) => unknown };

const DAY = 86_400_000;
const add = (iso: string, days: number) => isoDate(new Date(Date.parse(iso) + days * DAY).toISOString().slice(0, 10));
const span = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const persianDay = new Intl.DateTimeFormat("en-US-u-ca-persian", { day: "numeric", timeZone: "UTC" });

function monthStart(iso: string, calendar: string): string {
  const day = calendar === "jalali" ? parseInt(persianDay.format(Date.parse(iso)), 10) : Number(iso.slice(8));
  return add(iso, 1 - day);
}

const sum = <T>(rows: readonly T[], of: (row: T) => bigint) => rows.reduce((a, r) => a + of(r), 0n);
const within = (date: string, from: string, to: string) => date >= from && date <= to;
const baseUnit = () => iqd(0n).unit;

/** The `core.dashboard.shop` answer of the mock: the same figures as the server, worked out from the store. */
export function dashboardHandler(store: Store, core: Base) {
  return (input: ShopDashboardInput): ShopDashboard => {
    const now = today(store);
    const calendar = input.calendar ?? "gregorian";
    const to = input.to ?? now;
    const from = input.from ?? monthStart(to, calendar);
    const prevTo = input.prev_to ?? add(from, -1);
    const prevFrom = input.prev_from ?? add(prevTo, -span(from, to));

    const inBase = (i: Invoice) => !i.owed_unit;
    const posted = store.invoices.filter((i) => i.status === "posted" && i.kind === "sale" && inBase(i));
    const returns = store.invoices.filter((i) => i.status === "posted" && i.kind === "sale_return" && inBase(i));
    const net = (i: Invoice) => big(i.total) - (i.tax ? big(i.tax) : 0n);
    const cost = (i: Invoice) =>
      sum(i.lines, (l) => {
        const item = store.items.find((x) => x.id === l.item_id);
        return item ? BigInt(decMul(l.qty, item.cost.minor, 0)) : 0n;
      });
    const salesIn = (a: string, b: string) =>
      sum(
        posted.filter((i) => within(i.date, a, b)),
        net,
      ) -
      sum(
        returns.filter((i) => within(i.date, a, b)),
        net,
      );
    const grossIn = (a: string, b: string) =>
      salesIn(a, b) -
      sum(
        posted.filter((i) => within(i.date, a, b)),
        cost,
      ) +
      sum(
        returns.filter((i) => within(i.date, a, b)),
        cost,
      );
    const spent = (core["core.expense.list"]?.({}) ?? []) as CoreCapabilityTable["core.expense.list"]["output"];
    const expensesIn = (a: string, b: string) =>
      sum(
        spent.filter((e) => e.kind === "expense" && e.status === "posted" && within(e.date, a, b)),
        (e) => big(e.base),
      );
    const last14 = (of: (day: string) => bigint): Money[] =>
      Array.from({ length: 14 }, (_, n) => iqd(of(add(to, n - 13))));

    const receipts = store.payments.filter(
      (p) => p.kind === "receipt" && p.status === "posted" && p.amount.unit === baseUnit(),
    );
    const receivedIn = (a: string, b: string) =>
      sum(
        receipts.filter((p) => within(p.date, a, b)),
        (p) => big(p.amount),
      );
    const methods = new Map<string, bigint>();
    for (const p of receipts.filter((r) => within(r.date, from, to)))
      methods.set(p.method, (methods.get(p.method) ?? 0n) + big(p.amount));

    const accounts = store.moneyAccounts.filter((a) => a.balance.unit === baseUnit());
    const cashNow = sum(accounts, (a) => big(a.balance));
    // the money that moved after a day, taken back from today's balance
    const movedAfter = (day: string) =>
      sum(
        store.payments.filter((p) => p.status === "posted" && p.date > day && p.amount.unit === baseUnit()),
        (p) => (p.kind === "receipt" ? big(p.amount) : p.kind === "payment" ? -big(p.amount) : 0n),
      ) - expensesIn(add(day, 1), now);
    const cashAt = (day: string) => cashNow - movedAfter(day);

    const open = (kind: Invoice["kind"]) =>
      store.invoices.filter((i) => i.status === "posted" && i.kind === kind && big(i.total) > big(i.paid));
    const debtsOf = (rows: Invoice[], until: string): ShopDebts => {
      const due = rows.filter((i) => i.due_date <= until);
      const owed = (i: Invoice) => big(i.total) - big(i.paid);
      const byParty = new Map<string, ShopDebts["rows"][number]>();
      for (const i of due) {
        const row = byParty.get(i.party_id) ?? { party_id: i.party_id, name: i.party_name, amount: iqd(0n), days: 0 };
        row.amount = iqd(big(row.amount) + owed(i));
        row.days = Math.max(row.days, span(i.due_date, now));
        byParty.set(i.party_id, row);
      }
      return {
        count: byParty.size,
        amount: iqd(sum(due, owed)),
        foreign: [],
        rows: [...byParty.values()].sort((a, b) => Number(big(b.amount) - big(a.amount))).slice(0, 5),
      };
    };

    const waiting = store.cheques.filter(
      (c) =>
        (c.status === "on_hand" || c.status === "deposited" || c.status === "issued") && c.amount.unit === baseUnit(),
    );
    const side = (direction: "received" | "issued"): ShopChequeSide => {
      const mine = waiting.filter((c) => c.direction === direction);
      const part = (rows: typeof mine) => ({ count: rows.length, amount: iqd(sum(rows, (c) => big(c.amount))) });
      return {
        overdue: part(mine.filter((c) => c.due_date < now)),
        today: part(mine.filter((c) => c.due_date === now)),
        week: part(mine.filter((c) => c.due_date > now && c.due_date <= add(now, 7))),
      };
    };

    const bills = open("purchase");
    let balance = cashNow;
    const outlook = Array.from({ length: 14 }, (_, n) => {
      const date = add(now, n);
      const due = (d: string) => (n === 0 ? d <= date : d === date);
      const cheques = waiting.filter((c) => c.due_date === date);
      const incoming = sum(
        cheques.filter((c) => c.direction === "received"),
        (c) => big(c.amount),
      );
      const outgoing =
        sum(
          cheques.filter((c) => c.direction === "issued"),
          (c) => big(c.amount),
        ) +
        sum(
          bills.filter((b) => due(b.due_date)),
          (b) => big(b.total) - big(b.paid),
        );
      balance += incoming - outgoing;
      return { date, in: iqd(incoming), out: iqd(outgoing), balance: iqd(balance) };
    });

    const best = new Map<string, { item_id: string; name: string; qty: number; amount: bigint }>();
    for (const inv of posted.filter((i) => within(i.date, from, to)))
      for (const l of inv.lines) {
        const row = best.get(l.item_id) ?? { item_id: l.item_id, name: l.item_name, qty: 0, amount: 0n };
        row.qty += Number(l.qty);
        row.amount += big(l.total);
        best.set(l.item_id, row);
      }

    const statuses = { draft: 0, unpaid: 0, partial: 0, paid: 0, overdue: 0, void: 0 };
    for (const i of store.invoices.filter((x) => x.kind === "sale" && within(x.date, from, to))) {
      if (i.status !== "posted") statuses[i.status === "draft" ? "draft" : "void"] += 1;
      else if (big(i.paid) >= big(i.total)) statuses.paid += 1;
      else if (i.due_date < now) statuses.overdue += 1;
      else statuses[big(i.paid) > 0n ? "partial" : "unpaid"] += 1;
    }

    const byDay = span(from, to) < 62;
    const bucket = (a: string, b: string) => ({
      from: isoDate(a),
      to: isoDate(b),
      sales: iqd(salesIn(a, b)),
      profit: iqd(grossIn(a, b)),
    });
    const monthsBack = (count: number) => {
      const rows: [string, string][] = [];
      let start = monthStart(now, calendar);
      let end: string = now;
      for (let n = 0; n < count; n++) {
        rows.unshift([start, end]);
        end = add(start, -1);
        start = monthStart(end, calendar);
      }
      return rows;
    };
    const first = byDay ? add(to, -Math.max(29, span(from, to))) : from;
    const series = byDay
      ? Array.from({ length: span(first, to) + 1 }, (_, n) => bucket(add(first, n), add(first, n)))
      : monthsBack(12)
          .filter(([a, b]) => b >= from && a <= to)
          .map(([a, b]) => bucket(a, b));

    const thisMonth = monthStart(now, calendar);
    const lastFrom = monthStart(add(thisMonth, -1), calendar);
    const same = add(lastFrom, span(thisMonth, now));
    const lastTo = same < thisMonth ? same : add(thisMonth, -1);
    const sideOf = (a: string, b: string) => ({
      sales: iqd(salesIn(a, b)),
      expenses: iqd(expensesIn(a, b)),
      profit: iqd(grossIn(a, b) - expensesIn(a, b)),
    });

    const elsewhere = (warehouse: string, item: string) => Number(store.levels.get(`${warehouse}:${item}`) ?? "0");
    const stockRows = store.warehouses.map((w, index) => {
      let items = 0;
      let value = 0n;
      for (const item of store.items) {
        if (item.service || item.tracked === false) continue;
        const qty =
          index === 0
            ? Number(item.on_hand) - store.warehouses.slice(1).reduce((a, o) => a + elsewhere(o.id, item.id), 0)
            : elsewhere(w.id, item.id);
        if (qty === 0) continue;
        items += 1;
        value += BigInt(decMul(String(qty) as never, item.cost.minor, 0));
      }
      return { warehouse_id: w.id, name: w.name, items, value: iqd(value) };
    });

    const low = store.items.filter(
      (i) => i.active && Number(i.reorder_level) > 0 && Number(i.on_hand) <= Number(i.reorder_level),
    );
    const revenue = salesIn(from, to);
    const gross = grossIn(from, to);
    const margin = revenue > 0n ? Number((gross * 1000n) / revenue) / 10 : 0;
    const rate = [...store.settings.rates]
      .filter((r) => r.code === "USD")
      .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""))
      .at(-1);

    return {
      today: now,
      unit: baseUnit(),
      can: { sales: true, cost: true, money: true, stock: true },
      counts: {
        invoices: store.invoices.filter((i) => i.status !== "void").length,
        customers: store.parties.filter((p) => p.kind !== "supplier").length,
        items: store.items.length,
        warehouses: store.warehouses.length,
        accounts: store.moneyAccounts.length,
      },
      sales: {
        amount: iqd(revenue),
        prev: iqd(salesIn(prevFrom, prevTo)),
        today: iqd(salesIn(now, now)),
        count: posted.filter((i) => within(i.date, from, to)).length,
        foreign: [],
        spark: last14((d) => salesIn(d, d)),
      },
      received: {
        amount: iqd(receivedIn(from, to)),
        prev: iqd(receivedIn(prevFrom, prevTo)),
        methods: [...methods].map(([method, amount]) => ({ method, amount: iqd(amount) })),
        foreign: [],
        spark: last14((d) => receivedIn(d, d)),
      },
      cash: {
        amount: iqd(cashAt(to)),
        start: iqd(cashAt(add(from, -1))),
        foreign: store.moneyAccounts.filter((a) => a.balance.unit !== baseUnit()).map((a) => a.balance),
        spark: last14(cashAt),
      },
      profit: {
        amount: iqd(gross),
        prev: iqd(grossIn(prevFrom, prevTo)),
        margin_pct: String(margin) as never,
        missing_cost: false,
        spark: last14((d) => grossIn(d, d)),
      },
      expenses: { amount: iqd(expensesIn(from, to)), prev: iqd(expensesIn(prevFrom, prevTo)) },
      cheques: { received: side("received"), issued: side("issued") },
      debts: debtsOf(open("sale"), add(now, -1)),
      bills: debtsOf(bills, add(now, 7)),
      low_stock: {
        count: low.length,
        rows: low
          .slice(0, 5)
          .map((i) => ({ item_id: i.id, name: i.name, on_hand: i.on_hand, reorder: i.reorder_level })),
      },
      series: { by: byDay ? "day" : "month", rows: series },
      outlook: { start: iqd(cashNow), days: outlook },
      best: [...best.values()]
        .sort((a, b) => Number(b.amount - a.amount))
        .slice(0, 5)
        .map((b) => ({ item_id: b.item_id, name: b.name, qty: String(b.qty) as never, amount: iqd(b.amount) })),
      stock: { total: iqd(sum(stockRows, (r) => big(r.value))), foreign: [], rows: stockRows },
      month: {
        from: isoDate(thisMonth),
        last_from: isoDate(lastFrom),
        last_to: isoDate(lastTo),
        this: sideOf(thisMonth, now),
        last: sideOf(lastFrom, lastTo),
      },
      months: monthsBack(6).map(([a, b]) => ({ from: isoDate(a), to: isoDate(b), ...sideOf(a, b) })),
      statuses,
      receivable: { amount: iqd(sum(open("sale"), (i) => big(i.total) - big(i.paid))), foreign: [] },
      payable: { amount: iqd(sum(open("purchase"), (i) => big(i.total) - big(i.paid))), foreign: [] },
      flow: monthsBack(6).map(([a, b]) => {
        const paid = (kind: "receipt" | "payment") =>
          sum(
            store.payments.filter(
              (p) => p.kind === kind && p.status === "posted" && p.amount.unit === baseUnit() && within(p.date, a, b),
            ),
            (p) => big(p.amount.minor),
          );
        return {
          from: isoDate(a),
          to: isoDate(b),
          in: iqd(paid("receipt")),
          out: iqd(paid("payment") + expensesIn(a, b)),
        };
      }),
      usd_rate:
        baseUnit() === "USD" ? null : { rate: (rate?.rate ?? null) as never, date: (rate?.date ?? null) as never },
    };
  };
}
