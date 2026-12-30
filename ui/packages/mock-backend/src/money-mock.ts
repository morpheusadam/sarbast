/** The money capabilities of the shop screens, on top of the core mock handlers. */

import type { CoreCapabilityTable, IntStr, ShopExpenseRow, ShopPaymentDoc } from "@sarbast/client-core";
import { giveBack } from "./shop-books-mock";
import type { Store } from "./store";
import { today } from "./store";
import { big, foldName, iqd } from "./util";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
type Handlers = { [K in keyof CoreCapabilityTable]?: (input: In<K>) => Out<K> };
type Fail = (code: string, path?: string) => never;
type Need =
  | "core.transfer.save"
  | "core.money.save"
  | "core.payment.void"
  | "core.expense.list"
  | "core.expense.save"
  | "core.cashcount.save";
type Core = { [K in Need]: (input: In<K>) => Out<K> };

export type MoneyMockIds =
  | "core.money.page"
  | "core.money.by_reference"
  | "core.money.record"
  | "core.transfer.void"
  | "core.expense.page"
  | "core.cashcount.day";

type Details = Pick<ShopExpenseRow, "receipt_no" | "item_id" | "repeat" | "category_id" | "cash_id" | "method">;

export function moneyHandlers(store: Store, core: Core, fail: Fail) {
  const details = new Map<string, Details>();
  const cheques = new Map<string, string>();
  const fees = new Map<string, string>();
  const counts = new Map<string, { date: ReturnType<typeof today>; counted: bigint; difference: bigint }>();
  const money = (minor: bigint) => iqd(minor);
  const worth = (p: { base_minor?: string | null; amount: { minor: string } }) =>
    BigInt(p.base_minor ?? p.amount.minor);

  const invoiceOf = (payment: string) => store.invoices.find((i) => i.payments.some((p) => p.id === payment));

  const docs = (): ShopPaymentDoc[] =>
    store.payments.map((p) => {
      const invoice = invoiceOf(p.id);
      const cheque = store.cheques.find((c) => c.id === cheques.get(p.id));
      const fee = fees.get(p.id);
      return {
        ...p,
        ...(fee ? { fee_minor: fee } : {}),
        ...(invoice ? { invoice_number: invoice.number, invoice_id: invoice.id, invoice_kind: invoice.kind } : {}),
        ...(cheque ? { cheque_status: cheque.status, cheque_due: cheque.due_date } : {}),
        ...(invoice && p.status === "posted"
          ? {
              settles: [
                {
                  id: invoice.id,
                  number: invoice.number,
                  date: invoice.date,
                  // open now, plus what this document had paid on it
                  open: money(big(invoice.total) - big(invoice.paid) + worth(p)),
                },
              ],
            }
          : {}),
      };
    });

  const voidTransfer = (id: string) => {
    const doc = store.payments.find((p) => p.id === id);
    if (doc?.status !== "posted") fail("validation", "id");
    const from = store.moneyAccounts.find((a) => a.id === doc.account_id);
    const to = store.moneyAccounts.find((a) => a.id === doc.to_account_id);
    if (from) from.balance = { ...from.balance, minor: money(big(from.balance) + BigInt(doc.amount.minor)).minor };
    const arrived = BigInt((doc.received ?? doc.amount).minor);
    if (to) to.balance = { ...to.balance, minor: money(big(to.balance) - arrived).minor };
    doc.status = "void";
  };

  const save = (input: In<"core.money.record">) => {
    const done = core["core.money.save"](input);
    if (input.method === "cheque") {
      const doc = store.payments.find((p) => p.id === done.id);
      if (doc) {
        const id = `ch-${done.number}`;
        store.cheques.unshift({
          id,
          number: input.reference,
          bank: input.cheque_bank ?? "",
          party_name: doc.party_name,
          amount: doc.amount,
          due_date: input.cheque_due_date ?? input.date,
          received_date: input.date,
          direction: input.kind === "receipt" ? "received" : "issued",
          status: input.kind === "receipt" ? "on_hand" : "issued",
          endorsed_to: "",
          payment_id: doc.id,
        });
        cheques.set(done.id, id);
      }
    }
    return done;
  };

  const boxMethod = (id: string | null | undefined): ShopExpenseRow["method"] => {
    const box = store.moneyAccounts.find((a) => a.id === id);
    return box ? (box.kind === "bank" ? "transfer" : "cash") : "";
  };
  const rows = (): ShopExpenseRow[] =>
    core["core.expense.list"]({}).map((e) => {
      const more = details.get(e.id);
      return {
        ...e,
        party_id: null,
        party_name: "",
        receipt_no: more?.receipt_no ?? "",
        method: more?.method || boxMethod(more?.cash_id),
        item_id: more?.item_id ?? null,
        item_name: store.items.find((i) => i.id === more?.item_id)?.name ?? "",
        repeat: more?.repeat ?? false,
        category_id: more?.category_id ?? "",
        rate: null,
        cash_id: more?.cash_id ?? null,
      };
    });

  return {
    "core.money.page": (q) => {
      const found = docs()
        .filter(
          (p) =>
            (!q.no_void || p.status !== "void") &&
            (!q.no_transfers || p.kind !== "transfer") &&
            (!q.from || p.date >= q.from) &&
            (!q.to || p.date <= q.to) &&
            (!q.kind || p.kind === q.kind) &&
            (!q.method || p.method === q.method) &&
            (!q.account_id || p.account_id === q.account_id) &&
            (!q.party_id || p.party_id === q.party_id) &&
            (!q.search ||
              foldName(`${p.number} ${p.party_name} ${p.reference} ${p.invoice_number ?? ""}`).includes(
                foldName(q.search),
              )),
        )
        .sort((a, b) => b.date.localeCompare(a.date));
      const total = (kind: string) =>
        money(found.filter((p) => p.kind === kind && p.status === "posted").reduce((s, p) => s + worth(p), 0n));
      const from = q.offset ?? 0;
      return {
        rows: found.slice(from, from + (q.limit ?? 50)),
        count: found.length,
        totals: { received: total("receipt"), paid: total("payment") },
      };
    },
    "core.money.by_reference": ({ reference }) => {
      const plain = (s: string) => foldName(s).replace(/[^a-z0-9]/g, "");
      const key = plain(reference);
      if (key.length < 4) return [];
      return store.payments
        .filter((p) => plain(p.reference) === key)
        .slice(0, 5)
        .map((p) => ({ number: p.number, reference: p.reference }));
    },
    "core.money.record": (input) => {
      if (input.replaces) core["core.payment.void"]({ id: input.replaces, date: today(store) });
      const { invoice_ids, ...one } = input;
      const ids = invoice_ids?.length ? invoice_ids : one.invoice_id ? [one.invoice_id] : [];
      const open = ids
        .map((id) => store.invoices.find((i) => i.id === id))
        .filter((i) => i !== undefined)
        .sort((a, b) => a.date.localeCompare(b.date));
      if (open.length < 2) {
        const done = save({ ...one, invoice_id: ids[0] ?? null });
        return { ...done, ids: [done.id] };
      }
      // the mock splits the typed money by what each invoice still owes
      let left = BigInt(one.amount_minor);
      const done = open.flatMap((inv, n) => {
        const due = big(inv.total) - big(inv.paid);
        const part = n === open.length - 1 || due > left ? left : due;
        if (part <= 0n) return [];
        left -= part;
        return [save({ ...one, amount_minor: part.toString() as IntStr, invoice_id: inv.id })];
      });
      const first = done[0] ?? fail("money.amount_positive", "amount_minor");
      return { ...first, ids: done.map((d) => d.id) };
    },
    "core.transfer.save": (input) => {
      if (input.replaces) voidTransfer(input.replaces);
      const done = core["core.transfer.save"](input);
      if (input.fee_minor) fees.set(done.id, input.fee_minor);
      return done;
    },
    "core.transfer.void": ({ id }) => {
      voidTransfer(id);
      return { ok: true };
    },
    "core.expense.save": (input) => {
      const { replaces } = input;
      const old = store.journals.find((j) => j.id === replaces);
      if (old) {
        old.reversed = true;
        giveBack(store, old);
      }
      const done = core["core.expense.save"](input);
      details.set(done.id, {
        receipt_no: input.receipt_no ?? "",
        method: input.method ?? "",
        item_id: input.item_id ?? null,
        repeat: input.repeat ?? false,
        category_id: input.ledger_account_id ?? "",
        cash_id: input.account_id ?? null,
      });
      return done;
    },
    "core.expense.page": (q) => {
      const all = rows().filter((e) => e.status === "posted" && e.kind === (q.kind ?? "expense"));
      const period = all.filter((e) => (!q.from || e.date >= q.from) && (!q.to || e.date <= q.to));
      const found = period
        .filter(
          (e) =>
            (!q.category_id || e.category_id === q.category_id) &&
            (!q.search || foldName(`${e.number} ${e.reason} ${e.note} ${e.receipt_no}`).includes(foldName(q.search))),
        )
        .sort((a, b) => b.date.localeCompare(a.date));
      const sum = (list: ShopExpenseRow[]) => money(list.reduce((s, e) => s + big(e.base), 0n));
      const key = (e: ShopExpenseRow) => `${e.category_id}|${e.reason}`;
      const month = q.month_from ?? "";
      const entered = new Set(all.filter((e) => month && e.date >= month).map(key));
      const repeats = new Map<string, ShopExpenseRow>();
      for (const e of [...all].sort((a, b) => b.date.localeCompare(a.date)))
        if (month && e.date < month && !repeats.has(key(e))) repeats.set(key(e), e);
      const from = q.offset ?? 0;
      return {
        rows: found.slice(from, from + (q.limit ?? 50)),
        count: found.length,
        total: sum(found),
        categories: [...new Set(period.map((e) => e.category_id))].filter(Boolean).map((id) => {
          const list = period.filter((e) => e.category_id === id);
          return { id, name: list[0]?.account_name ?? "", count: list.length, total: sum(list) };
        }),
        repeats: [...repeats.values()].filter((e) => e.repeat && !entered.has(key(e))),
      };
    },
    "core.cashcount.day": () => ({
      date: today(store),
      boxes: store.moneyAccounts
        .filter((a) => a.kind === "cash" && a.active !== false)
        .map((a) => {
          const moved = (kind: string) =>
            store.payments
              .filter(
                (p) => p.account_id === a.id && p.kind === kind && p.status === "posted" && p.date === today(store),
              )
              .reduce((s, p) => s + BigInt(p.amount.minor), 0n);
          // a counted difference is booked on the day too, as the server books it
          const last = counts.get(a.id);
          const off = last && last.date === today(store) ? last.difference : 0n;
          const got = moved("receipt") + (off > 0n ? off : 0n);
          const gave = moved("payment") + (off < 0n ? -off : 0n);
          const same = (minor: bigint) => ({ ...a.balance, minor: money(minor).minor });
          return {
            account_id: a.id,
            name: a.name,
            unit: a.balance.unit,
            opening: same(big(a.balance) - got + gave),
            received: same(got),
            paid: same(gave),
            expected: a.balance,
            last: last ? { date: last.date, counted: same(last.counted), difference: same(last.difference) } : null,
            denominations: [],
          };
        }),
    }),
    "core.cashcount.save": (input) => {
      const account = store.moneyAccounts.find((a) => a.id === input.account_id);
      const difference = account ? BigInt(input.counted_minor) - big(account.balance) : 0n;
      const first = !account || account === store.moneyAccounts[0];
      const done = first ? core["core.cashcount.save"](input) : { id: `cc-${account.id}`, number: "CC-1" };
      if (account) {
        account.balance = { ...account.balance, minor: input.counted_minor };
        counts.set(account.id, { date: today(store), counted: BigInt(input.counted_minor), difference });
      }
      return done;
    },
  } satisfies Handlers;
}
