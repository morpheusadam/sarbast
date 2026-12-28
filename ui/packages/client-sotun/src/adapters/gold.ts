/**
 * Adapters of the `gold` area package. Owner: the `gold` package (not glue).
 *
 * UI capability ids served here (docs/DECISIONS.md, "Capability ownership"), each one a thin call
 * to an `sb_gold.*` capability of sarbast-gold (docs/decisions/gold.md):
 *   - gold.rate.today        -> sb_gold.rate.today
 *   - gold.rate.set          -> sb_gold.rate.set (buy above sell is refused)
 *   - gold.dashboard         -> sb_gold.dashboard.get
 *   - gold.tag.list          -> sb_gold.tag.list
 *   - gold.tag.intake        -> sb_gold.tag.intake (pieces into stock, metal posted)
 *   - gold.tag.update        -> sb_gold.tag.update (correct a piece still in stock)
 *   - gold.tag.photo         -> sb_gold.tag.photo
 *   - gold.tag.set_photo     -> sb_gold.tag.set_photo
 *   - gold.tag.set_rfid      -> sb_gold.tag.set_rfid
 *   - gold.tag.delete        -> sb_gold.tag.delete
 *   - gold.tag.repair_start / repair_finish -> sb_gold.tag.repair_start / repair_finish
 *   - gold.tag.move          -> sb_gold.tag.move (to a showcase or a person)
 *   - gold.tag.count         -> sb_gold.tag.count (scanned codes against stock)
 *   - gold.tag.docs          -> sb_gold.tag.docs
 *   - gold.tag.batches       -> sb_gold.tag.batches (intake batches with totals)
 *   - gold.tag.bulk_update   -> sb_gold.tag.bulk_update (jewel tools: one field on many pieces)
 *   - gold.tag.breakdown     -> sb_gold.tag.breakdown (stones back to the store, piece closed)
 *   - gold.counter.complete  -> sb_gold.counter.complete (posts money and metal to the ledger)
 *   - gold.fixing.book       -> sb_gold.fixing.book
 *   - gold.fixing.create     -> sb_gold.fixing.create (turns open metal into money)
 *   - gold.wholesale.list    -> sb_gold.wholesale.list
 *   - gold.wholesale.tx      -> sb_gold.wholesale.tx (metal issued to or received from a wholesaler)
 *   - gold.party.balance     -> sb_gold.party.balance
 *   - gold.opening.post      -> sb_gold.opening.post (metal the shop starts with)
 *   - gold.voucher.*         -> sb_gold.voucher.* (one document with weight and money lines)
 *   - gold.party.account     -> sb_gold.party.account
 *   - gold.box.status        -> sb_gold.box.status
 *   - gold.workshop.*        -> sb_gold.workshop.* (metal with craftsmen)
 *   - gold.stone.*           -> sb_gold.stone.* (loose stones, weighed in carats)
 *   - gold.plating.*         -> sb_gold.plating.* (plating charges)
 *   - gold.price.*, gold.worksheet.* -> sb_gold.price.*, sb_gold.worksheet.* (jewel pricing)
 *   - gold.coin.*            -> sb_gold.coin.* (coins and bars, counted by number)
 *   - gold.assay.*           -> sb_gold.assay.* (conditional gold and its grading)
 *   - gold.lab.*             -> sb_gold.lab.*
 *   - gold.settings.get      -> sb_gold.settings.get
 *   - gold.settings.save     -> sb_gold.settings.save
 *
 * The backend answers a gold rule break as `validation` with a `gold.*` issue code; the gold
 * screens show a message per `gold.*` envelope code, so that issue code is lifted to the envelope.
 * Every capability answers `module_disabled` while the gold switch is off.
 */
import { SotunError } from "../errors";
import type { Adapter, AdapterMap, Api } from "../registry";

type Empty = Record<string, never>;
type Ok = { ok: boolean };
type Done = { id: string; number: string };
/** A saved voucher document comes back with the list-row shape (RD-6). */
type Saved = Done & { voucher?: unknown };
type Input = Record<string, unknown>;

/** Lift the first `gold.*` issue code of a validation error to the envelope code. */
async function lift<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (e) {
    if (e instanceof SotunError && e.envelope.code === "validation") {
      const issue = e.envelope.issues.find((i) => i.code.startsWith("gold."));
      if (issue) throw new SotunError({ ...e.envelope, code: issue.code });
    }
    throw e;
  }
}

const read =
  <O>(id: string): Adapter<Empty, O> =>
  (_input, api) =>
    lift(api.cap<O>(id, {}));

const write =
  <I extends Input, O>(id: string, pick: (input: I) => Input): Adapter<I, O> =>
  (input, api) =>
    lift(api.cap<O>(id, pick(input)));

const makingCharge = (r: Record<string, unknown>) => ({
  id: String(r.id),
  code: String(r.code ?? ""),
  name: String(r.name ?? ""),
  basis: r.basis,
  amount_minor: String(r.amount_minor ?? "0"),
  percent: String(r.percent ?? "0"),
  adjust_percent: String(r.adjust_percent ?? "0"),
  note: String(r.note ?? ""),
});

const workLabel = (r: Record<string, unknown>) => ({
  id: String(r.id),
  code: String(r.code ?? ""),
  name: String(r.name ?? ""),
});
const labelModel = (type: unknown) => (type === "kind" ? "work_kind" : "work_group");

export const adapters: AdapterMap = {
  "gold.workshop.labels": async (_input: never, api: Api) => {
    const groups = await api.crud("gold", "work_group").list({ limit: 500, sort: "code" });
    const kinds = await api.crud("gold", "work_kind").list({ limit: 500, sort: "code" });
    return { groups: groups.items.map(workLabel), kinds: kinds.items.map(workLabel) };
  },
  "gold.workshop.label_save": async (input: Input, api: Api) => {
    const crud = api.crud("gold", labelModel(input.type));
    const { id, type: _kind, ...fields } = input as Record<string, unknown> & { id?: string };
    void _kind;
    if (!id) return workLabel(await crud.create(fields));
    const old = await crud.get(id);
    return workLabel(await crud.update(id, old.version, fields));
  },
  "gold.workshop.label_delete": async (input: Input, api: Api) => {
    const crud = api.crud("gold", labelModel(input.type));
    const old = await crud.get(String(input.id));
    await crud.delete(String(input.id), old.version);
    return { ok: true };
  },
  "gold.making.list": async (_input: never, api: Api) => {
    const { items } = await api.crud("gold", "making_charge").list({ limit: 500, sort: "code" });
    return items.map(makingCharge);
  },
  "gold.making.save": async (input: Input, api: Api) => {
    const crud = api.crud("gold", "making_charge");
    const { id, ...fields } = input as Record<string, unknown> & { id?: string };
    if (!id) return makingCharge(await crud.create(fields));
    const old = await crud.get(id);
    return makingCharge(await crud.update(id, old.version, fields));
  },
  "gold.making.delete": async (input: { id: string }, api: Api) => {
    const crud = api.crud("gold", "making_charge");
    const old = await crud.get(input.id);
    await crud.delete(input.id, old.version);
    return { ok: true };
  },
  "gold.rate.today": read("sb_gold.rate.today"),
  "gold.rate.set": write<{ karats: unknown[]; metals?: unknown[]; ounce_minor?: string; date?: string }, Ok>(
    "sb_gold.rate.set",
    (i) => ({
      karats: i.karats,
      date: i.date,
      metals: i.metals,
      ounce_minor: i.ounce_minor,
    }),
  ),
  "gold.dashboard": read("sb_gold.dashboard.get"),
  "gold.tag.list": read("sb_gold.tag.list"),
  "gold.tag.batches": read("sb_gold.tag.batches"),
  "gold.tag.bulk_update": write<Input, Ok & { changed: number; skipped: number; dry_run: boolean }>(
    "sb_gold.tag.bulk_update",
    (i) => ({ ...i }),
  ),
  "gold.tag.photo": write<Input, { data_url: string | null }>("sb_gold.tag.photo", (i) => ({ id: i.id })),
  "gold.tag.set_photo": write<Input, Ok & { has_photo: boolean }>("sb_gold.tag.set_photo", (i) => ({ ...i })),
  "gold.tag.set_rfid": write<Input, Ok>("sb_gold.tag.set_rfid", (i) => ({ ...i })),
  "gold.tag.intake": write<Input, Done & { tags: string[] }>("sb_gold.tag.intake", (i) => ({
    party_id: i.party_id,
    rows: i.rows,
    note: i.note,
    supplier_wage_minor: i.supplier_wage_minor,
    label_only: i.label_only,
  })),
  "gold.tag.update": write<Input, Ok>("sb_gold.tag.update", (i) => ({ ...i })),
  "gold.tag.delete": write<{ id: string }, Ok>("sb_gold.tag.delete", (i) => ({ id: i.id })),
  "gold.tag.repair_start": write<Input, Ok>("sb_gold.tag.repair_start", (i) => ({ ...i })),
  "gold.tag.repair_finish": write<Input, Ok>("sb_gold.tag.repair_finish", (i) => ({ ...i })),
  "gold.tag.move": write<Input, Done>("sb_gold.tag.move", (i) => ({ ...i })),
  "gold.tag.count": write<Input, unknown>("sb_gold.tag.count", (i) => ({ ...i })),
  "gold.tag.docs": write<Input, unknown>("sb_gold.tag.docs", (i) => ({ kind: i.kind })),
  "gold.counter.complete": write<
    {
      party_id: string | null;
      lines: unknown[];
      trade_ins: unknown[];
      payments: unknown[];
      tax_exempt?: boolean;
      discount_minor?: string;
      excess?: string;
      date?: string;
    },
    Done
  >("sb_gold.counter.complete", (i) => ({
    party_id: i.party_id,
    lines: i.lines,
    trade_ins: i.trade_ins,
    payments: i.payments,
    tax_exempt: i.tax_exempt,
    discount_minor: i.discount_minor,
    excess: i.excess,
    date: i.date,
  })),
  "gold.fixing.book": read("sb_gold.fixing.book"),
  "gold.fixing.create": write<
    {
      party_id: string;
      weight?: string;
      grams_21?: string;
      rate_minor?: string;
      amount_minor?: string;
      karat?: number;
      fineness?: string;
      close_all?: boolean;
      date?: string;
      unit?: string;
      unit_id?: string;
      fx_rate?: string;
      rate_source?: string;
      accept_stale?: boolean;
    },
    Ok
  >("sb_gold.fixing.create", (i) => ({
    unit: i.unit,
    unit_id: i.unit_id,
    fx_rate: i.fx_rate,
    rate_source: i.rate_source,
    accept_stale: i.accept_stale,
    party_id: i.party_id,
    weight: i.weight,
    grams_21: i.grams_21,
    rate_minor: i.rate_minor,
    amount_minor: i.amount_minor,
    karat: i.karat,
    fineness: i.fineness,
    close_all: i.close_all,
    date: i.date,
  })),
  "gold.fixing.void": write<{ id: string; reason?: string }, Ok>("sb_gold.fixing.void", (i) => ({
    id: i.id,
    reason: i.reason,
  })),
  "gold.wholesale.list": read("sb_gold.wholesale.list"),
  "gold.wholesale.tx": write<
    {
      party_id: string;
      direction: string;
      weight: string;
      karat: number;
      wage_minor: string;
      note: string;
      over_limit_ok?: boolean;
      tax_exempt?: boolean;
      unit?: string;
      fx_rate?: string;
      rate_source?: string;
      accept_stale?: boolean;
    },
    Ok
  >("sb_gold.wholesale.tx", (i) => ({
    unit: i.unit,
    fx_rate: i.fx_rate,
    rate_source: i.rate_source,
    accept_stale: i.accept_stale,
    party_id: i.party_id,
    direction: i.direction,
    weight: i.weight,
    karat: i.karat,
    wage_minor: i.wage_minor,
    note: i.note,
    over_limit_ok: i.over_limit_ok,
    tax_exempt: i.tax_exempt,
  })),
  "gold.party.statement": write<
    { party_id: string },
    {
      lines: { date: string; number: string; kind: string; doc_id: string; weight: string; balance: string }[];
      balance: string;
    }
  >("sb_gold.party.statement", (i) => ({ party_id: i.party_id })),
  "gold.party.balances": write<Record<string, never>, { party_id: string; karat: number; weight: string }[]>(
    "sb_gold.party.balances",
    () => ({}),
  ),
  "gold.party.balance": write<{ party_id: string }, { karat: number; weight: string }[]>(
    "sb_gold.party.balance",
    (i) => ({ party_id: i.party_id }),
  ),
  "gold.opening.post": write<{ date: string; lines: unknown[] }, Done>("sb_gold.opening.post", (i) => ({
    date: i.date,
    lines: i.lines,
  })),
  "gold.party.limit": write<{ party_id: string }, { karat: number; weight: string | null }>(
    "sb_gold.party.limit",
    (i) => ({ party_id: i.party_id }),
  ),
  "gold.party.limit_set": write<{ party_id: string; weight: string | null }, { karat: number; weight: string | null }>(
    "sb_gold.party.limit_set",
    (i) => ({ party_id: i.party_id, weight: i.weight }),
  ),
  "gold.voucher.save": write<
    {
      party_id: string;
      lines: unknown[];
      date?: string;
      note?: string;
      over_limit_ok?: boolean;
      tax_exempt?: boolean;
      header?: unknown;
    },
    Saved
  >("sb_gold.voucher.save", (i) => ({
    party_id: i.party_id,
    lines: i.lines,
    date: i.date,
    note: i.note,
    over_limit_ok: i.over_limit_ok,
    tax_exempt: i.tax_exempt,
    header: i.header,
  })),
  "gold.voucher.save_draft": write<
    { party_id: string; lines: unknown[]; date?: string; note?: string; header?: unknown },
    { id: string }
  >("sb_gold.voucher.save_draft", (i) => ({
    party_id: i.party_id,
    lines: i.lines,
    date: i.date,
    note: i.note,
    header: i.header,
  })),
  "gold.voucher.drafts": read("sb_gold.voucher.drafts"),
  "gold.voucher.post_draft": write<{ id: string }, Saved>("sb_gold.voucher.post_draft", (i) => ({ id: i.id })),
  "gold.voucher.discard_draft": write<{ id: string }, Ok>("sb_gold.voucher.discard_draft", (i) => ({ id: i.id })),
  "gold.closing.preview": write<Input, Input>("sb_gold.closing.preview", (i) => ({ ...i })),
  "gold.closing.apply": write<Input, Input>("sb_gold.closing.apply", (i) => ({ ...i })),
  "gold.closing.list": read("sb_gold.closing.list"),
  "gold.voucher.describe": write<{ id: string; note: string }, Ok>("sb_gold.voucher.describe", (i) => ({
    id: i.id,
    note: i.note,
  })),
  "gold.voucher.void": write<{ id: string; reason?: string }, Ok>("sb_gold.voucher.void", (i) => ({
    id: i.id,
    ...(i.reason ? { reason: i.reason } : {}),
  })),
  "gold.voucher.list": read("sb_gold.voucher.list"),
  "gold.metal.stock": read("sb_gold.metal.stock"),
  "gold.box.status": write<{ from?: string }, unknown>("sb_gold.box.status", (i) => (i.from ? { from: i.from } : {})),
  "gold.party.account": write<
    { party_id: string },
    { metal: string; silver: string; platinum: string; money: unknown }
  >("sb_gold.party.account", (i) => ({
    party_id: i.party_id,
  })),
  "gold.assay.receive": write<Input, Done>("sb_gold.assay.receive", (i) => i),
  "gold.assay.result": write<Input, Ok & { applied?: number }>("sb_gold.assay.result", (i) => i),
  "gold.assay.void": write<{ id: string; reason?: string }, Ok>("sb_gold.assay.void", (i) => ({
    id: i.id,
    ...(i.reason ? { reason: i.reason } : {}),
  })),
  "gold.assay.list": read("sb_gold.assay.list"),
  "gold.lab.save": write<Input, { id: string }>("sb_gold.lab.save", (i) => i),
  "gold.lab.list": read("sb_gold.lab.list"),
  "gold.coin.save": write<Input, { id: string }>("sb_gold.coin.save", (i) => i),
  "gold.coin.list": read("sb_gold.coin.list"),
  "gold.item.save": write<Input, { id: string; code: string }>("sb_gold.item.save", (i) => i),
  "gold.item.set_active": write<Input, Ok>("sb_gold.item.set_active", (i) => i),
  "gold.item.list": read("sb_gold.item.list"),
  "gold.item.photo": write<{ id: string }, { data_url: string | null }>("sb_gold.item.photo", (i) => ({ id: i.id })),
  "gold.item.set_photo": write<Input, Ok & { has_photo: boolean }>("sb_gold.item.set_photo", (i) => ({ ...i })),
  "gold.item.link_tags": write<Input, { changed: number }>("sb_gold.item.link_tags", (i) => i),
  "gold.item.migrate": write<Input, { items: number; tags: number; coins: number }>("sb_gold.item.migrate", (i) => i),
  "gold.coin.move": write<Input, Done>("sb_gold.coin.move", (i) => i),
  "gold.coin.void": write<{ id: string; reason?: string }, Ok>("sb_gold.coin.void", (i) => ({
    id: i.id,
    ...(i.reason ? { reason: i.reason } : {}),
  })),
  "gold.coin.history": read("sb_gold.coin.history"),
  "gold.tag.breakdown": write<{ id: string }, Ok>("sb_gold.tag.breakdown", (i) => ({ id: i.id })),
  "gold.stone.save": write<Input, { id: string }>("sb_gold.stone.save", (i) => i),
  "gold.stone.list": read("sb_gold.stone.list"),
  "gold.stone.move": write<Input, Done>("sb_gold.stone.move", (i) => i),
  "gold.stone.void": write<{ id: string; reason?: string }, Ok>("sb_gold.stone.void", (i) => ({
    id: i.id,
    ...(i.reason ? { reason: i.reason } : {}),
  })),
  "gold.stone.history": read("sb_gold.stone.history"),
  "gold.plating.save": write<Input, { id: string }>("sb_gold.plating.save", (i) => i),
  "gold.plating.list": read("sb_gold.plating.list"),
  "gold.alloy.save": write<Input, { id: string; number: string }>("sb_gold.alloy.save", (i) => i),
  "gold.alloy.list": read("sb_gold.alloy.list"),
  "gold.plater_fee.save": write<Input, { id: string }>("sb_gold.plater_fee.save", (i) => i),
  "gold.plater_fee.list": read("sb_gold.plater_fee.list"),
  "gold.conversion.post": write<Input, { id: string; number: string }>("sb_gold.conversion.post", (i) => i),
  "gold.conversion.void": write<{ id: string; reason?: string }, Ok>("sb_gold.conversion.void", (i) => ({
    id: i.id,
    ...(i.reason ? { reason: i.reason } : {}),
  })),
  "gold.conversion.list": read("sb_gold.conversion.list"),
  "gold.einvoice.list": read("sb_gold.einvoice.list"),
  "gold.einvoice.queue": write<Input, unknown>("sb_gold.einvoice.queue", (i) => ({ id: i.id })),
  "gold.einvoice.payload": write<Input, unknown>("sb_gold.einvoice.payload", (i) => ({ id: i.id })),
  "gold.einvoice.quarterly": write<Input, unknown>("sb_gold.einvoice.quarterly", (i) => ({ from: i.from, to: i.to })),
  "gold.einvoice.set_status": write<Input, Ok>("sb_trade.einvoice.set_status", (i) => i),
  "gold.commitment.save": write<Input, { id: string }>("sb_gold.commitment.save", (i) => i),
  "gold.commitment.settle": write<Input, Ok>("sb_gold.commitment.settle", (i) => i),
  "gold.commitment.list": read("sb_gold.commitment.list"),
  "gold.commitment.report": read("sb_gold.commitment.report"),
  "gold.custody.save": write<Input, { id: string }>("sb_gold.custody.save", (i) => i),
  "gold.custody.settle": write<Input, Ok>("sb_gold.custody.settle", (i) => i),
  "gold.custody.list": read("sb_gold.custody.list"),
  "gold.custody.photo": write<Input, { data_url: string | null }>("sb_gold.custody.photo", (i) => ({ id: i.id })),
  "gold.custody.set_photo": write<Input, Ok & { has_photo: boolean }>("sb_gold.custody.set_photo", (i) => ({ ...i })),
  "gold.plating.move": write<Input, Done>("sb_gold.plating.move", (i) => i),
  "gold.plating.void": write<{ id: string; reason?: string }, Ok>("sb_gold.plating.void", (i) => ({
    id: i.id,
    ...(i.reason ? { reason: i.reason } : {}),
  })),
  "gold.plating.history": read("sb_gold.plating.history"),
  "gold.price.save": write<Input, { id: string }>("sb_gold.price.save", (i) => i),
  "gold.price.list": read("sb_gold.price.list"),
  "gold.worksheet.save": write<Input, { id: string }>("sb_gold.worksheet.save", (i) => i),
  "gold.worksheet.list": read("sb_gold.worksheet.list"),
  "gold.worksheet.apply": write<Input, { count: number }>("sb_gold.worksheet.apply", (i) => i),
  "gold.workshop.move": write<Input, Done>("sb_gold.workshop.move", (i) => i),
  "gold.workshop.void": write<{ id: string; reason?: string }, Ok>("sb_gold.workshop.void", (i) => ({
    id: i.id,
    ...(i.reason ? { reason: i.reason } : {}),
  })),
  "gold.workshop.list": read("sb_gold.workshop.list"),
  "gold.settings.get": read("sb_gold.settings.get"),
  "gold.settings.save": write<Input, Ok>("sb_gold.settings.save", (i) => ({
    karats: i.karats,
    default_wage_mode: i.default_wage_mode,
    ...(typeof i.ref_karat === "number" ? { ref_karat: i.ref_karat } : {}),
    default_deduction_pct: i.default_deduction_pct,
    rate_source: i.rate_source,
    show_customer_display: i.show_customer_display,
    scale_only_weight: i.scale_only_weight,
    made_goods: i.made_goods,
  })),
};
