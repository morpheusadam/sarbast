import {
  type CoreCapabilityTable,
  decAdd,
  decMul,
  decNeg,
  decStr,
  intStr,
  type Invoice,
  type InvoiceDraft,
  type InvoiceLine,
  type InvoicePageQuery,
  type InvoiceSummary,
  type InvoiceTender,
  type Money,
} from "@sarbast/client-core";
import { mainOf, move } from "./stock-mock";
import type { Store } from "./store";
import { today } from "./store";
import { big, foldName, iqd } from "./util";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
type Base = { [K in keyof CoreCapabilityTable]?: (input: CoreCapabilityTable[K]["input"]) => Out<K> };
type Fail = (code: string, path?: string) => never;
type Convert = (minor: bigint, unit: string, rate: string, base: string) => bigint;

const WALK_IN = "WALKIN";

/** Shares `amount` over the lines by their totals; the last one takes the rounding. */
function spread(amount: bigint, totals: readonly bigint[]): bigint[] {
  const sum = totals.reduce((a, b) => a + b, 0n);
  if (sum <= 0n) return totals.map(() => 0n);
  let [seen, given] = [0n, 0n];
  return totals.map((v) => {
    seen += v;
    const share = (amount * seen) / sum - given;
    given += share;
    return share;
  });
}

const grossOf = (l: { qty: string; unit_price_minor?: string }) => BigInt(decMul(l.qty, l.unit_price_minor ?? "0", 0));

/**
 * What the Sales & Inventory edition adds to the invoice calls, on top of the shared ones: an unnamed customer, packs,
 * one discount for the whole invoice, debts kept in a foreign currency, payments saved with the invoice, edits, and
 * goods that move in and out of the warehouses.
 */
export function shopHandlers(store: Store, base: Base, convert: Convert, fail: Fail) {
  const call = <K extends keyof CoreCapabilityTable>(id: K, input: In<K>): Out<K> =>
    (base[id] as unknown as (input: In<K>) => Out<K>)(input);
  const byId = (id: string) => store.invoices.find((i) => i.id === id) ?? fail("invoice.not_found", "id");

  const walkIn = () => {
    const known = store.parties.find((p) => p.code === WALK_IN);
    if (known) return known.id;
    const made = call("core.party.create", {
      name: "مشتری متفرقه",
      kind: "customer",
      phone: "",
      phone2: "",
      phone3: "",
      phone4: "",
      group: "",
      city: "",
      credit_limit_minor: null,
      tax_id: "",
      address: "",
      notes: "",
    });
    const party = store.parties.find((p) => p.id === made.id);
    if (party) party.code = WALK_IN;
    return made.id;
  };

  /** Goods of a posted invoice leave or arrive; `back` takes the movement back. */
  const goods = (inv: Invoice, back = false) => {
    const incoming = (inv.kind === "purchase" || inv.kind === "sale_return") !== back;
    for (const l of inv.lines) {
      const item = store.items.find((i) => i.id === l.item_id);
      if (!item || item.service || item.tracked === false) continue;
      const place = l.warehouse_id || inv.warehouse_id || mainOf(store).id;
      move(store, item, place, incoming ? "in" : "out", incoming ? l.qty : decNeg(l.qty), inv.number);
    }
  };

  /** As on the server: what a passer-by brings back comes out of the money the sale took, or the chosen account. */
  const walkInRefund = (inv: Invoice, sale: string | undefined, chosen: string | undefined): InvoiceTender[] => {
    if (inv.kind !== "sale_return" || !sale || store.parties.find((p) => p.id === inv.party_id)?.code !== WALK_IN)
      return [];
    const owed = inv.owed_unit && inv.doc_total ? inv.doc_total : inv.total;
    const refuse = () => fail("invoice.walk_in_refund", "refund_account_id");
    if (chosen) {
      const account = store.moneyAccounts.find((a) => a.id === chosen);
      if (account?.balance.unit !== owed.unit) refuse();
      const method = account?.kind === "bank" ? "transfer" : "cash";
      return [{ account_id: chosen, amount_minor: owed.minor, method, reference: "" }];
    }
    // money in by (account, way), less what earlier returns paid back that way
    const held = new Map<string, { account_id: string; method: InvoiceTender["method"]; sum: bigint }>();
    const add = (of: Invoice | undefined, sign: bigint) => {
      for (const p of of?.payments ?? []) {
        const account_id = store.payments.find((x) => x.id === p.id)?.account_id;
        if (!account_id || p.method === "cheque" || p.amount.unit !== owed.unit) continue;
        const key = `${account_id} ${p.method}`;
        const row = held.get(key) ?? { account_id, method: p.method, sum: 0n };
        held.set(key, { ...row, sum: row.sum + sign * big(p.amount) });
      }
    };
    add(
      store.invoices.find((i) => i.id === sale),
      1n,
    );
    for (const i of store.invoices) if (i.return_of?.id === sale && i.status !== "void" && i.id !== inv.id) add(i, -1n);
    const min = (a: bigint, b: bigint) => (a < b ? a : b);
    let free = [...held.values()].reduce((s, r) => s + r.sum, 0n);
    let left = big(owed);
    const out: InvoiceTender[] = [];
    for (const { account_id, method, sum } of held.values()) {
      const take = min(min(sum, left), free);
      if (take <= 0n) continue;
      out.push({ account_id, amount_minor: intStr(take.toString()), method, reference: "" });
      left -= take;
      free -= take;
    }
    if (left > 0n) refuse();
    return out;
  };

  const settle = (inv: Invoice, rows: readonly InvoiceTender[]) => {
    const incoming = inv.kind === "sale" || inv.kind === "purchase_return";
    for (const p of rows) {
      const before = big(inv.paid);
      call("core.money.save", {
        ...p,
        reference: p.reference ?? "",
        kind: incoming ? "receipt" : "payment",
        party_id: inv.party_id,
        invoice_id: inv.id,
        date: p.date ?? inv.date,
      });
      const paid = inv.payments.at(-1);
      if (paid && p.reference) paid.reference = p.reference;
      if (inv.owed_unit && inv.rate && inv.doc_total && paid) {
        const [w = "0", f = ""] = inv.rate.split(".");
        const doc =
          paid.amount.unit === inv.owed_unit
            ? BigInt(paid.amount.minor)
            : ((big(inv.paid) - before) * 100n * 10n ** BigInt(f.length)) / BigInt(w + f);
        inv.paid_doc = {
          unit: inv.owed_unit,
          minor: intStr((BigInt(inv.paid_doc?.minor ?? "0") + doc).toString()),
        };
      }
    }
    const open = big(inv.total) - big(inv.paid);
    if (open > 0n && store.parties.find((p) => p.id === inv.party_id)?.code === WALK_IN)
      fail("invoice.walk_in_debt", "party_id");
  };

  /** Everything or nothing: a failed step puts the books back as they were. */
  const whole = <T>(run: () => T): T => {
    const before = structuredClone({
      items: store.items,
      parties: store.parties,
      invoices: store.invoices,
      payments: store.payments,
      moneyAccounts: store.moneyAccounts,
      moves: store.moves,
      levels: store.levels,
    });
    try {
      return run();
    } catch (error) {
      Object.assign(store, before);
      throw error;
    }
  };

  const save = (draft: InvoiceDraft) => {
    if (draft.lines.length === 0) fail("invoice.lines_required", "lines");
    const party = draft.party_id || (draft.walk_in ? walkIn() : "");
    const old = draft.replaces ? byId(draft.replaces) : undefined;
    if (old?.kind.endsWith("_return")) fail("invoice.edit.kind", "replaces");
    if (old && old.kind !== draft.kind && big(old.paid) > 0n) fail("invoice.edit.kind_paid", "kind");
    if (old && returnsLeft(old)) fail("invoice.edit.returned", "replaces");
    const owed = draft.owed_in_doc && draft.doc_unit ? draft.doc_unit : "";
    const rate = owed ? (draft.rate ?? store.settings.rates.find((r) => r.code === owed)?.rate ?? "") : "";
    if (owed && !rate) fail("money.rate_missing", "rate");
    const books = (minor: bigint) => (owed ? convert(minor, owed, rate, iqd(0).unit) : minor);
    const typed = draft.lines.map((l) => ({ gross: grossOf(l), discount: BigInt(l.discount_minor || "0") }));
    const all = BigInt(draft.discount_minor ?? "0");
    const nets = typed.map((l) => l.gross - l.discount);
    if (all > nets.reduce((a, b) => a + b, 0n)) fail("validation", "discount_minor");
    const shares = spread(all, nets);
    const { payments, replaces, walk_in, warehouse_id, discount_minor, owed_in_doc, ...plain } = draft;
    void [replaces, walk_in, owed_in_doc];
    if (old?.status === "posted") goods(old, true);
    const done = call("core.invoice.save", {
      ...plain,
      party_id: party,
      // a return line without a price stays without one: it is priced from its invoice
      lines: draft.lines.map((l, n) =>
        l.unit_price_minor === undefined
          ? l
          : {
              ...l,
              unit_price_minor: intStr(books(BigInt(l.unit_price_minor)).toString()),
              discount_minor: intStr(books((typed[n]?.discount ?? 0n) + (shares[n] ?? 0n)).toString()),
            },
      ),
    });
    const inv = byId(done.id);
    inv.lines.forEach((l, n) => {
      const as = draft.lines[n];
      if (as) l.input = as;
      const place = as?.warehouse_id || warehouse_id;
      l.warehouse_id = place ?? null;
      l.warehouse_name = store.warehouses.find((w) => w.id === place)?.name ?? null;
    });
    inv.warehouse_id = warehouse_id ?? null;
    inv.warehouse_name = store.warehouses.find((w) => w.id === warehouse_id)?.name ?? null;
    inv.spread_minor = discount_minor ?? intStr("0");
    if (owed && inv.doc_total) {
      const doc = (minor: bigint): Money => ({ unit: owed, minor: intStr(minor.toString()) });
      const sub = typed.reduce((a, l) => a + l.gross, 0n);
      const off = typed.reduce((a, l) => a + l.discount, all);
      inv.owed_unit = owed;
      inv.doc_subtotal = doc(sub);
      inv.doc_discount = doc(off);
      inv.doc_tax = doc(BigInt(inv.doc_total.minor) - sub + off);
      inv.paid_doc = doc(0n);
      inv.lines.forEach((l, n) => {
        l.doc_total = doc((nets[n] ?? 0n) - (shares[n] ?? 0n));
      });
    }
    if (old) {
      const buyer = store.parties.find((p) => p.id === old.party_id);
      const sign = old.kind === "sale" ? 1n : -1n;
      if (old.status === "posted" && buyer) buyer.balance = iqd(big(buyer.balance) - sign * big(old.total));
      if (big(old.paid) > big(inv.total)) fail("invoice.edit.below_paid", "lines");
      old.status = "void";
      old.replaced_by = inv.id;
      inv.replaces = old.id;
      inv.edits = (old.edits ?? 0) + 1;
      if (!draft.number && old.kind === draft.kind) inv.number = old.number;
      inv.payments = old.payments;
      inv.paid = old.paid;
      if (old.paid_doc) inv.paid_doc = old.paid_doc;
      old.payments = [];
      old.paid = iqd(0);
      inv.pay_status = payStatus(inv);
    }
    // as on the server: a quotation owes nothing and takes no money
    if (inv.status === "posted") {
      goods(inv);
      settle(inv, payments ?? []);
    }
    return { id: inv.id, number: inv.number };
  };

  const returnsLeft = (inv: Invoice) => store.invoices.some((i) => i.return_of?.id === inv.id && i.status !== "void");
  const payStatus = (i: Invoice) =>
    big(i.paid) === 0n ? ("unpaid" as const) : big(i.paid) >= big(i.total) ? ("paid" as const) : ("partial" as const);

  const voidPayments = (inv: Invoice) => {
    for (const p of [...inv.payments]) call("core.payment.void", { id: p.id, date: today(store) });
  };

  const summary = (i: Invoice): InvoiceSummary => {
    const { lines, payments, subtotal, discount, tax, notes, return_of, ...rest } = i;
    void [lines, payments, subtotal, discount, tax, notes, return_of];
    return rest;
  };

  return {
    "core.invoice.save": (draft: InvoiceDraft) =>
      whole(() => {
        if (draft.kind.endsWith("_return")) {
          const done = call("core.invoice.save", draft);
          if (draft.post) {
            const inv = byId(done.id);
            goods(inv);
            settle(
              inv,
              draft.payments?.length ? draft.payments : walkInRefund(inv, draft.return_of, draft.refund_account_id),
            );
          }
          return done;
        }
        return save(draft);
      }),
    "core.invoice.void": (input: In<"core.invoice.void">) =>
      whole(() => {
        const inv = byId(input.id);
        const posted = inv.status === "posted";
        if (input.with_payments) voidPayments(inv);
        else if (input.keep_payments && inv.payments.length > 0) {
          if (store.parties.find((p) => p.id === inv.party_id)?.code === WALK_IN)
            fail("invoice.void.walk_in", "keep_payments");
          inv.payments = [];
          inv.paid = iqd(0);
          inv.pay_status = "unpaid";
          if (inv.paid_doc) inv.paid_doc = { ...inv.paid_doc, minor: intStr("0") };
        } else if (posted && big(inv.paid) > 0n) fail("bad_transition");
        const done = call("core.invoice.void", input);
        if (posted) goods(inv, true);
        return done;
      }),
    "core.invoice.convert": (input: In<"core.invoice.convert">) =>
      whole(() => {
        const inv = byId(input.id);
        const posted = inv.status === "posted";
        const done = call("core.invoice.convert", input);
        goods(inv, posted);
        if (!posted) settle(inv, input.payments ?? []);
        return done;
      }),
    "core.invoice.page": (q: InvoicePageQuery): Out<"core.invoice.page"> => {
      const day = today(store);
      const text = foldName(q.search ?? "");
      const open = (i: Invoice) => i.status === "posted" && big(i.paid) < big(i.total);
      const found = store.invoices.filter(
        (i) =>
          !i.replaced_by &&
          (!q.kind || i.kind === q.kind) &&
          (!q.party_id || i.party_id === q.party_id) &&
          !(q.no_returns && i.kind.endsWith("_return")) &&
          (q.status ? i.status === q.status : i.status !== "void") &&
          (!q.from || i.date >= q.from) &&
          (!q.to || i.date <= q.to) &&
          (!text || [i.number, i.party_name, i.notes].some((x) => foldName(x).includes(text))) &&
          (!q.pay ||
            (q.pay === "open"
              ? open(i)
              : q.pay === "overdue"
                ? open(i) && i.due_date < day
                : i.status === "posted" && i.pay_status === q.pay)),
      );
      found.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
      const sum = (pick: (i: Invoice) => bigint) => found.reduce((a, i) => a + pick(i), 0n);
      const [total, paid] = [sum((i) => big(i.total)), sum((i) => big(i.paid))];
      const from = q.offset ?? 0;
      return {
        rows: found.slice(from, from + (q.limit ?? 50)).map(summary),
        count: found.length,
        totals: { total: iqd(total), paid: iqd(paid), open: iqd(total - paid) },
      };
    },
  };
}

/** A line as it was typed, in single units of the item. */
export function inUnits(l: InvoiceDraft["lines"][number], size: string): Pick<InvoiceLine, "qty" | "unit_price"> {
  const qty = decStr(decAdd(decMul(l.qty, size, 6), "0"));
  return { qty, unit_price: iqd((BigInt(l.unit_price_minor ?? "0") * 1000n) / BigInt(decMul(size, "1000", 0))) };
}
