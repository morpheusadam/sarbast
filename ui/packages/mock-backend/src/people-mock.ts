import type { DebtRow, DebtUnit, FollowUp, IntStr, IsoDate, Money, Party, PartyDocument } from "@sarbast/client-core";
import { type CoreCapabilityTable, intStr, isoDate } from "@sarbast/client-core";
import type { Store } from "./store";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Out<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["output"];
type Base = Partial<Record<keyof CoreCapabilityTable, unknown>>;

const GRACE_DAYS = 30;
const PREFIX: Record<string, string> = { supplier: "S-", employee: "E-", other: "O-" };

/** The people capabilities: the mock twin of `sb_party`'s `people` module, plus the few older ones
 * it widens (foreign currencies of opening balances, promises on the contact log). */
export function peopleHandlers(store: Store, base: Base) {
  const call = <K extends keyof CoreCapabilityTable>(id: K, input: In<K>): Out<K> =>
    (base[id] as unknown as (input: In<K>) => Out<K>)(input);
  /** Dollar and other foreign cells per party, filled by opening balances in another currency. */
  const foreign = new Map<string, Map<string, bigint>>();
  /** The date each party gave, the day it was written down and the receipts that existed then. */
  const promises = new Map<string, { on: string; noted: string; before: Set<string> }>();
  const promiseOfCall = new Map<string, string>();

  const unitOf = () => store.parties[0]?.balance.unit ?? store.settings.profile.currency;
  const money = (unit: string, n: bigint): Money => ({ unit, minor: intStr(n) });
  const abs = (n: bigint) => (n < 0n ? -n : n);
  const cellsOf = (p: Party): Money[] =>
    [p.balance, ...[...(foreign.get(p.id) ?? [])].sort().map(([unit, n]) => money(unit, n))].filter(
      (m) => BigInt(m.minor) !== 0n,
    );
  const sums = (cells: readonly Money[], sign: 1n | -1n): Money[] => {
    const by = new Map<string, bigint>();
    for (const c of cells) {
      const n = BigInt(c.minor) * sign;
      if (n > 0n) by.set(c.unit, (by.get(c.unit) ?? 0n) + n);
    }
    return [...by].map(([unit, n]) => money(unit, n));
  };
  const day = (value?: string) => value ?? isoDate(store.now().toISOString().slice(0, 10));
  const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

  const documentsOf = (id: string): PartyDocument[] => [
    ...store.invoices
      .filter((i) => i.party_id === id)
      .map((i) => ({ id: i.id, number: i.number, type: i.kind, date: i.date, amount: i.total, status: i.status })),
    ...store.payments
      .filter((x) => x.party_id === id && x.kind !== "transfer")
      .map((x) => ({
        id: x.id,
        number: x.number,
        type: x.kind as "receipt" | "payment",
        date: x.date,
        amount: x.amount,
        status: x.status,
      })),
  ];

  /** Oldest debt first: what of each sale is still open, and how long the paid ones took. */
  const aging = (p: Party, asOf: string) => {
    const docs = documentsOf(p.id)
      .filter((d) => d.status === "posted" && d.date <= asOf)
      .sort((a, b) => a.date.localeCompare(b.date));
    const debts = docs
      .filter((d) => d.type === "sale")
      .map((d) => ({ date: d.date, open: BigInt(d.amount.minor), due: "" }));
    for (const d of debts) {
      const due = new Date(Date.parse(d.date) + GRACE_DAYS * 86_400_000);
      d.due = due.toISOString().slice(0, 10);
    }
    let weighted = 0n;
    let covered = 0n;
    let payments = 0;
    for (const r of docs.filter((d) => d.type === "receipt")) {
      let left = BigInt(r.amount.minor);
      let used = false;
      for (const d of debts) {
        const n = left < d.open ? left : d.open;
        if (n <= 0n) continue;
        d.open -= n;
        left -= n;
        weighted += n * BigInt(Math.max(0, daysBetween(d.date, r.date)));
        covered += n;
        used = true;
      }
      if (used) payments += 1;
    }
    // a balance with no sale behind it (an opening balance) dates from the day the contact was added
    const rest = BigInt(p.balance.minor) - debts.reduce((s, d) => s + d.open, 0n);
    if (rest > 0n) {
      const due = new Date(Date.parse(p.created_on) + GRACE_DAYS * 86_400_000).toISOString().slice(0, 10);
      debts.unshift({ date: p.created_on, open: rest, due });
    }
    const late = debts.filter((d) => d.open > 0n && d.due < asOf);
    const total = late.reduce((s, d) => s + d.open, 0n);
    const bal = BigInt(p.balance.minor);
    return {
      overdue: total < bal ? total : bal > 0n ? bal : 0n,
      since: late[0],
      usual: covered > 0n ? Number(weighted / covered) : null,
      payments,
    };
  };

  return {
    "core.opening.post": (input: In<"core.opening.post">): Out<"core.opening.post"> => {
      const base_ = unitOf();
      const other = input.lines.flatMap((l) => ("party_id" in l && l.unit && l.unit !== base_ ? [l] : []));
      for (const l of other) {
        const cells = foreign.get(l.party_id) ?? new Map<string, bigint>();
        const n = BigInt(l.amount_minor) * (l.side === "owes_us" ? 1n : -1n);
        cells.set(l.unit!, (cells.get(l.unit!) ?? 0n) + n);
        foreign.set(l.party_id, cells);
      }
      const rest = input.lines.filter((l) => !(other as typeof input.lines).includes(l));
      if (rest.length === 0) return { id: `opening-${foreign.size}` } as Out<"core.opening.post">;
      return call("core.opening.post", { ...input, lines: rest });
    },
    "core.party.foreign_balances": () =>
      [...foreign].map(([party_id, cells]) => ({
        party_id,
        balance: [...cells].map(([unit, n]) => money(unit, n)),
      })),
    "core.party.page": (input: In<"core.party.page">): Out<"core.party.page"> => {
      const list = call("core.party.list", {
        kind: input.kind ?? "all",
        staff: input.staff,
        all: true,
      });
      const q = (input.q ?? "").trim().toLowerCase();
      const found = list
        .filter((p) => input.hidden || p.active !== false || cellsOf(p).length > 0)
        .filter((p) => !input.group || p.group === input.group)
        .filter((p) => `${p.name} ${p.code} ${p.phone}`.toLowerCase().includes(q))
        .map((p) => ({ ...p, balances: cellsOf(p) }));
      const tabs = {
        all: () => true,
        owes_us: (p: Party) => (p.balances ?? []).some((c) => BigInt(c.minor) > 0n),
        we_owe: (p: Party) => (p.balances ?? []).some((c) => BigInt(c.minor) < 0n),
        settled: (p: Party) => (p.balances ?? []).length === 0,
      };
      const rank = (p: Party) => (p.balances ?? []).reduce((s, c) => s + abs(BigInt(c.minor)), 0n);
      const sort = input.sort ?? "debt";
      const rows = found.filter(tabs[input.tab ?? "all"]).sort((a, b) => {
        if (sort === "newest") return store.parties.indexOf(b) - store.parties.indexOf(a);
        if (sort === "code") return a.code.localeCompare(b.code);
        if (sort === "debt" && rank(a) !== rank(b)) return rank(a) < rank(b) ? 1 : -1;
        return a.name.localeCompare(b.name);
      });
      const offset = input.offset ?? 0;
      const all = found.flatMap((p) => p.balances);
      return {
        rows: rows.slice(offset, offset + (input.limit ?? 50)),
        total: rows.length,
        counts: {
          all: found.length,
          owes_us: found.filter(tabs.owes_us).length,
          we_owe: found.filter(tabs.we_owe).length,
          settled: found.filter(tabs.settled).length,
        },
        owes_us: sums(all, 1n),
        we_owe: sums(all, -1n),
        groups: [...new Set(store.parties.map((p) => p.group).filter(Boolean))].sort(),
      };
    },
    "core.party.next_code": ({ kind }: In<"core.party.next_code">) => {
      const prefix = PREFIX[kind ?? "customer"] ?? "C-";
      const max = Math.max(
        0,
        ...store.parties.filter((p) => p.code.startsWith(prefix)).map((p) => Number(p.code.slice(2)) || 0),
      );
      return { code: `${prefix}${String(max + 1).padStart(4, "0")}` };
    },
    "core.party.card": ({ id }: In<"core.party.card">): Out<"core.party.card"> => {
      const docs = documentsOf(id).filter((d) => d.status === "posted");
      const count = (type: string) => docs.filter((d) => d.type === type).length;
      const party = store.parties.find((p) => p.id === id);
      const age = party ? aging(party, day()) : null;
      return {
        invoices: {
          sale: count("sale"),
          purchase: count("purchase"),
          sale_return: count("sale_return"),
          purchase_return: count("purchase_return"),
        },
        received: sums(
          docs.filter((d) => d.type === "receipt").map((d) => d.amount),
          1n,
        ),
        paid: sums(
          docs.filter((d) => d.type === "payment").map((d) => d.amount),
          1n,
        ),
        last_visit:
          docs
            .map((d) => d.date)
            .sort()
            .at(-1) ?? null,
        avg_pay_days: age?.usual ?? null,
        payments: age?.payments ?? 0,
      };
    },
    "core.party.documents": (input: In<"core.party.documents">): Out<"core.party.documents"> => {
      const rows = documentsOf(input.id)
        .filter((d) => !input.kind || d.type === input.kind)
        .filter((d) => {
          const want = input.status;
          if (!want) return true;
          if (want === "draft" || want === "posted" || want === "void") return d.status === want;
          const inv = store.invoices.find((i) => i.id === d.id && (i.kind === "sale" || i.kind === "purchase"));
          if (!inv || d.status !== "posted") return false;
          return want === "overdue" ? inv.pay_status !== "paid" && inv.due_date < day() : inv.pay_status === want;
        })
        .filter((d) => (!input.from || d.date >= input.from) && (!input.to || d.date <= input.to))
        .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
      const offset = input.offset ?? 0;
      return { total: rows.length, rows: rows.slice(offset, offset + (input.limit ?? 50)) };
    },
    "core.party.debts": ({ as_of }: In<"core.party.debts">): Out<"core.party.debts"> => {
      const cells = store.parties.flatMap((p) => cellsOf(p).map((c) => ({ p, c })));
      const units = [...new Set(cells.map((x) => x.c.unit))].sort((a, b) =>
        a === unitOf() ? -1 : b === unitOf() ? 1 : a.localeCompare(b),
      );
      const out: DebtUnit[] = units.map((unit) => {
        const side = (sign: 1n | -1n) => {
          const rows: DebtRow[] = cells
            .filter((x) => x.c.unit === unit && BigInt(x.c.minor) * sign > 0n)
            .map(({ p, c }) => ({
              party_id: p.id,
              code: p.code,
              name: p.name,
              phone: p.phone,
              amount: money(unit, abs(BigInt(c.minor))),
            }))
            .sort((a, b) => (BigInt(a.amount.minor) < BigInt(b.amount.minor) ? 1 : -1));
          return {
            rows,
            total: money(
              unit,
              rows.reduce((s, r) => s + BigInt(r.amount.minor), 0n),
            ),
          };
        };
        const [us, we] = [side(1n), side(-1n)];
        return { unit, owes_us: us.rows, owes_us_total: us.total, we_owe: we.rows, we_owe_total: we.total };
      });
      return { as_of: isoDate(day(as_of)), units: out };
    },
    "core.party.followups": (input: In<"core.party.followups">): Out<"core.party.followups"> => {
      const asOf = day(input.as_of);
      const rows = store.parties
        .filter((p) => BigInt(p.balance.minor) > 0n)
        .flatMap((p): FollowUp[] => {
          const age = aging(p, asOf);
          const given = promises.get(p.id);
          const paid =
            given &&
            documentsOf(p.id).some(
              (d) => d.type === "receipt" && d.status === "posted" && d.date >= given.noted && !given.before.has(d.id),
            );
          const promised = given && !paid ? given.on : null;
          if (age.overdue <= 0n && !(promised && promised <= asOf)) return [];
          const usual = age.payments >= 3 ? age.usual : null;
          return [
            {
              party_id: p.id,
              code: p.code,
              name: p.name,
              phone: p.phone,
              balance: p.balance,
              overdue: money(p.balance.unit, age.overdue),
              days_late: age.since ? daysBetween(age.since.due, asOf) : null,
              usual_days: usual,
              later_than_usual: usual !== null && !!age.since && daysBetween(age.since.date, asOf) > usual,
              promised_on: promised ? isoDate(promised) : null,
            },
          ];
        });
      const rank = (r: FollowUp) => (!r.promised_on ? 1 : r.promised_on <= asOf ? 0 : 2);
      const size = (r: FollowUp) =>
        input.sort === "days" ? BigInt(r.days_late ?? 0) : BigInt(r.overdue.minor as IntStr);
      rows.sort((a, b) => rank(a) - rank(b) || (size(a) < size(b) ? 1 : size(a) > size(b) ? -1 : 0));
      const offset = input.offset ?? 0;
      return {
        as_of: isoDate(asOf),
        rows: rows.slice(offset, offset + (input.limit ?? 50)),
        total: rows.length,
        promised_due: rows.filter((r) => rank(r) === 0).length,
        overdue: sums(
          rows.map((r) => r.overdue),
          1n,
        ),
      };
    },
    "core.party.statement": (input: In<"core.party.statement">): Out<"core.party.statement"> => {
      const out = call("core.party.statement", input);
      const cells = foreign.get(input.id);
      const open = call("core.party.list", { kind: "all", all: true }).find((p) => p.id === input.id);
      return {
        ...out,
        units: [unitOf(), ...[...(cells?.keys() ?? [])].sort()],
        balances: open ? cellsOf(open) : out.balances,
      };
    },
    "core.party.add_call": (input: In<"core.party.add_call">): Out<"core.party.add_call"> => {
      const saved = call("core.party.add_call", input);
      if (input.promised_on) {
        promises.set(input.id, {
          on: input.promised_on,
          noted: day(input.date),
          before: new Set(documentsOf(input.id).map((d) => d.id)),
        });
        promiseOfCall.set(saved.id, input.promised_on);
      }
      return { ...saved, promised_on: input.promised_on ?? null };
    },
    "core.party.calls": (input: In<"core.party.calls">): Out<"core.party.calls"> =>
      call("core.party.calls", input).map((c) => ({
        ...c,
        promised_on: (promiseOfCall.get(c.id) as IsoDate | undefined) ?? null,
      })),
  };
}
