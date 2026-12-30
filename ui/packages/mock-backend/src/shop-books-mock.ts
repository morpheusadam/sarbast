/** The simple pages of the shop: number previews, the boxes and banks with their counts, the short profit page. */
import {
  type CoreCapabilityTable,
  decMul,
  type ExpenseRow,
  intStr,
  type IsoDate,
  type Money,
  type MoneyAccount,
  type NumberKind,
  type SimpleProfitKey,
} from "@sarbast/client-core";
import type { MockAccount, Store } from "./store";
import { big, iqd } from "./util";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
type People = { "core.party.next_code"?: (input: In<"core.party.next_code">) => { code: string } };

type MockExpense = ExpenseRow & { entry: string; cash_id: string };
export const expenseLog = new WeakMap<object, MockExpense[]>();
export const expensesOf = (store: Store): MockExpense[] => expenseLog.get(store) ?? [];

export function addToMoneyAccount(store: Store, id: string, minor: bigint) {
  const account = store.moneyAccounts.find((a) => a.id === id);
  if (account) account.balance = { ...account.balance, minor: intStr(big(account.balance) + minor) };
}

/** A reversed entry gives back what it moved in the boxes and banks. */
export function giveBack(store: Store, entry: Store["journals"][number]) {
  for (const l of [...(entry.opening ?? []), ...(entry.cash ?? [])]) addToMoneyAccount(store, l.account_id, -l.minor);
}

/** What went into (+) or out of (-) one box or bank, reversed documents left out. */
function moves(store: Store, id: string): { date: IsoDate; minor: bigint }[] {
  const paid = store.payments
    .filter((p) => p.status === "posted")
    .flatMap((p) => {
      const out = p.kind === "receipt" ? 1n : -1n;
      const own = p.account_id === id ? [{ date: p.date, minor: out * BigInt(p.amount.minor) }] : [];
      const arrived = p.to_account_id === id ? [{ date: p.date, minor: BigInt((p.received ?? p.amount).minor) }] : [];
      return [...own, ...arrived];
    });
  const entries = store.journals
    .filter((j) => !j.reversed && !j.mirror)
    .flatMap((j) =>
      [...(j.opening ?? []), ...(j.cash ?? [])]
        .filter((l) => l.account_id === id)
        .map((l) => ({ date: j.date, minor: l.minor })),
    );
  return [...paid, ...entries];
}

export const accountRow = (store: Store, a: MockAccount, n: number): MoneyAccount => ({
  ...a,
  ledger_id: a.id,
  code: a.code ?? String(n + 1).padStart(3, "0"),
  class: a.class ?? "asset",
  category: a.category ?? "",
  counts: {
    moves: moves(store, a.id).length,
    payments: store.payments.filter((p) => p.account_id === a.id && p.kind !== "transfer").length,
    expenses: expensesOf(store).filter((e) => e.cash_id === a.id).length,
  },
});

export function shopBooksHandlers(store: Store, people: People) {
  const seq = (kind: string, prefix: string) => `${prefix}${(store.counters[kind] ?? 0) + 1}`;
  const next: Record<NumberKind, () => string> = {
    item: () => `IT-${String(store.items.length + 1).padStart(3, "0")}`,
    warehouse: () => `WH-0${store.warehouses.length}`,
    party: () => people["core.party.next_code"]?.({}).code ?? "",
    sale: () => seq("sale", "S-"),
    purchase: () => seq("purchase", "P-"),
    receipt: () => seq("receipt", "R-"),
    payment: () => seq("payment", "PY-"),
    expense: () => seq("journal", "J-"),
    move: () => `SC-${store.stockCounts.length + 1}`,
    bank: () => String(store.moneyAccounts.length + 1).padStart(3, "0"),
    journal: () => seq("journal", "J-"),
  };
  return {
    "core.shop.next_number": ({ kind }: In<"core.shop.next_number">) => ({ number: next[kind]() }),
    "core.shop.bank_report": ({ from, to }: In<"core.shop.bank_report">): Out<"core.shop.bank_report"> => ({
      rows: store.moneyAccounts.flatMap((a, n) => {
        if (a.active === false) return [];
        const { id, code, name, class: kind } = accountRow(store, a, n);
        const unit = a.balance.unit;
        const list = moves(store, id);
        const sum = (rows: { minor: bigint }[]) => rows.reduce((s, m) => s + m.minor, 0n);
        const of = (minor: bigint): Money => ({ unit, minor: intStr(minor) });
        const inside = list.filter((m) => (!from || m.date >= from) && (!to || m.date <= to));
        const balance = big(a.balance) - sum(list.filter((m) => to && m.date > to));
        const debit = sum(inside.filter((m) => m.minor > 0n));
        const credit = -sum(inside.filter((m) => m.minor < 0n));
        return [
          {
            id,
            code,
            name,
            class: kind,
            currency: unit,
            opening: of(balance - debit + credit),
            debit: of(debit),
            credit: of(credit),
            balance: of(balance),
          },
        ];
      }),
    }),
    "core.shop.profit_simple": ({ from, to }: In<"core.shop.profit_simple">): Out<"core.shop.profit_simple"> => {
      const docs = store.invoices.filter((i) => i.status === "posted" && i.date >= from && i.date <= to);
      const goods = new Set(store.items.filter((i) => !i.service && i.tracked !== false).map((i) => i.id));
      const add = <T>(rows: readonly T[], value: (x: T) => bigint) => rows.reduce((s, x) => s + value(x), 0n);
      const sign = (kind: string) => (kind.endsWith("_return") ? -1n : 1n);
      const sold = docs.filter((i) => i.kind.startsWith("sale"));
      const bought = docs.filter((i) => i.kind.startsWith("purchase"));
      const sales = add(sold, (i) => sign(i.kind) * (big(i.total) - big(i.tax)));
      const purchases = add(bought, (i) => sign(i.kind) * (big(i.total) - big(i.tax)));
      const loose = add(bought, (i) =>
        add(
          i.lines.filter((l) => !goods.has(l.item_id ?? "")),
          (l) => sign(i.kind) * big(l.total),
        ),
      );
      const costOf = (id: string) => big(store.items.find((i) => i.id === id)?.cost ?? iqd(0));
      const lines = sold.flatMap((i) =>
        i.lines.filter((l) => goods.has(l.item_id ?? "")).map((l) => ({ ...l, of: sign(i.kind) })),
      );
      const cogs = add(lines, (l) => l.of * BigInt(decMul(l.qty, costOf(l.item_id ?? "").toString(), 0)));
      const spent = expensesOf(store).filter(
        (e) =>
          e.kind === "expense" &&
          e.date >= from &&
          e.date <= to &&
          !store.journals.find((j) => j.id === e.entry)?.reversed,
      );
      const expenses = add(spent, (e) => big(e.base));
      const second = store.settings.rates.find((r) => r.code === "USD")?.rate;
      const amounts = (minor: bigint): Money[] => [
        iqd(minor),
        // whole-number demo rate; dollars have two decimals
        ...(second ? [{ unit: "USD", minor: intStr((minor * 100n) / BigInt(second.split(".")[0] ?? "1")) }] : []),
      ];
      const row = (key: SimpleProfitKey, minor: bigint) => ({ key, amounts: amounts(minor) });
      return {
        currencies: amounts(0n).map((m) => m.unit),
        rows: [
          row("sales", sales),
          row("purchases_in", purchases - loose),
          row("cogs", cogs),
          row("purchases_no_stock", loose),
          row("expenses", expenses),
          row("fx", 0n),
          row("net", sales - cogs - loose - expenses),
        ],
        missing_cost: lines.some((l) => costOf(l.item_id ?? "") === 0n),
      };
    },
  };
}
