import {
  type DecStr,
  type IntStr,
  decAdd,
  decCmp,
  decDiv,
  decMul,
  decRound,
  decStr,
  decSub,
  errorEnvelope,
  intStr,
  isoDate,
  vatOf,
} from "@sarbast/client-core";
import type {
  ConversionLine,
  CommitmentItem,
  CustodyItem,
  GoldEInvoice,
  GoldEInvoiceWaiting,
  PriceItem,
  Worksheet,
  GoldBoxStatus,
  GoldCapabilityTable,
  Karat,
  Voucher,
  VoucherHeader,
  VoucherLine,
  Assay,
  AssayLab,
  Coin,
  GoldItem,
  CoinDoc,
  Stone,
  StoneDoc,
  Plating,
  PlatingDoc,
  AlloyDoc,
  PlaterFee,
  WorkshopDoc,
  TagDoc,
  GoldTagBatch,
  ClosingOptions,
  ClosingPreview,
  ClosingRecord,
} from "@sarbast/client-gold/contract";
import { MockFailure } from "./core-handlers";
import { ACC, type PostLine, moneyCode, postJournal } from "./posting";
import { type Store, nextNumber, today } from "./store";
import { big, iqd, usd } from "./util";

/** The mithqal in milligrams from the country profile (grams, e.g. "4.608" or "5"); 4608 when unset. */
function mithqalMg(store: Store): bigint {
  const grams = String(store.settings.profile.mithqal_grams ?? "4.608");
  const m = /^(\d+)(?:\.(\d+))?$/.exec(grams.trim());
  if (!m) return 4608n;
  const frac = `${m[2] ?? ""}000`.slice(0, 3);
  const mg = BigInt(m[1] ?? "0") * 1000n + BigInt(frac);
  return mg > 0n ? mg : 4608n;
}

/** Signed money effect of one draft line on the party (positive = they owe more); no money effect = 0. */
function draftEffect(kind: string, amountMinor: IntStr | undefined): IntStr {
  const n = BigInt(amountMinor ?? "0");
  const up = kind === "sell" || kind === "claim_money" || kind === "money_out" || kind === "cheque_out";
  const down = kind === "buy" || kind === "debt_money" || kind === "money_in" || kind === "cheque_in";
  return intStr(up ? n : down ? -n : 0n);
}

type In<K extends keyof GoldCapabilityTable> = GoldCapabilityTable[K]["input"];
type Out<K extends keyof GoldCapabilityTable> = GoldCapabilityTable[K]["output"];
export type GoldHandlers = { [K in keyof GoldCapabilityTable]: (input: In<K>) => Out<K> };

const PURITY: Record<Karat, string> = { 24: "1", 22: "0.916", 21: "0.875", 18: "0.75" };

/** Converts grams of any karat to grams of 21k (3 decimals). */
function to21(weight: string, karat: Karat): string {
  return decMul(decMul(weight, PURITY[karat], 6), "1.142857", 3);
}

type Metals = { metal: DecStr; silver: DecStr; platinum: DecStr };
const noMetals = (): Metals => ({ metal: decStr("0"), silver: decStr("0"), platinum: decStr("0") });

/** Fine grams of a silver or platinum weight at its fineness (per mille). */
function fineGrams(weight: string, fineness: string | undefined, path: string): string {
  if (!fineness || decCmp(fineness, "1") < 0 || decCmp(fineness, "1000") > 0) invalid("validation", path);
  return decMul(decMul(weight, fineness, 6), "0.001", 3);
}

/** Short text the way the server keeps it: trimmed, bounded, empty dropped. */
const shortText = (v: unknown, max: number): string | undefined => {
  const t = typeof v === "string" ? v.trim().slice(0, max) : "";
  return t || undefined;
};

/** What the server keeps next to a posted voucher: the header block and each line's sub-type and extra inputs. */
function voucherDetails(header: VoucherHeader | undefined, lines: VoucherLine[]) {
  const h: VoucherHeader = {};
  for (const k of [
    "direction",
    "receiver",
    "deliverer",
    "currency",
    "metal",
    "cashbox",
    "tracking",
    "rate_source",
  ] as const) {
    const t = shortText(header?.[k], 120);
    if (t) (h as Record<string, string>)[k] = t;
  }
  const rows = lines.map((l) => {
    const extra: Record<string, string> = {};
    for (const [k, v] of Object.entries(l.extra ?? {}).slice(0, 16)) {
      const t = shortText(v, 200);
      if (t) extra[k.slice(0, 40)] = t;
    }
    return { op: shortText(l.op, 40), extra: Object.keys(extra).length > 0 ? extra : undefined };
  });
  const tagged = rows.some((r) => r.op || r.extra);
  if (Object.keys(h).length === 0 && !tagged) return null;
  return { header: Object.keys(h).length > 0 ? h : undefined, lines: rows };
}

function invalid(code: string, path: string): never {
  const envelope = errorEnvelope(code, "validation", { retryable: false });
  envelope.issues.push({ path, code, params: {} });
  throw new MockFailure(envelope);
}

export function goldHandlers(store: Store): GoldHandlers {
  const tagBatches: GoldTagBatch[] = [];
  const tagDocs: { kind: "move" | "count"; doc: TagDoc }[] = [];
  const tagPhotos = new Map<string, string>();
  const itemPhotos = new Map<string, string>();
  const drafts: {
    id: string;
    party_id: string;
    date: string;
    lines: VoucherLine[];
    note: string | null;
    header?: VoucherHeader;
  }[] = [];
  const g = store.gold;
  const vouchers: Voucher[] = [];
  /** Closing (archive) never deletes: archived documents are only hidden and read-only. */
  const archivedIds = new Set<string>();
  const archivedTagDocs = new Set<string>();
  const closings: ClosingRecord[] = [];
  const archivedParties = new Set<string>();
  const effects = new Map<string, Metals & { party: string; money: bigint; stock: Metals }>();
  /** Silver and platinum put in by opening lines. */
  const opened = noMetals();
  const labs: AssayLab[] = [];
  /** A lab id as given, or the lab record of a contact tagged lab (made on first use). */
  const resolveLab = (labId?: string, labPartyId?: string): string | undefined => {
    if (labId) return labId;
    if (!labPartyId) return undefined;
    if (!labs.some((l) => l.id === labPartyId)) {
      const p = store.parties.find((x) => x.id === labPartyId);
      labs.push({ id: labPartyId, name: p?.name ?? "", phone: p?.phone ?? null, address: null, party_id: labPartyId });
    }
    return labPartyId;
  };
  const conversions: (ConversionLine & { lab_id: string | null })[] = [];
  // what a fixing moved, so voiding it can put the open metal and the books back
  const fixingUndo = new WeakMap<
    object,
    { pos: (typeof g.unfixed)[number]; owesUs: boolean; w21: string; value: bigint }
  >();
  const conversionRest = (lab: string | null, account: ConversionLine["account"]) =>
    conversions
      .filter((c) => !c.void && c.lab_id === lab && c.account === account)
      .reduce((sum, c) => decStr(c.kind === "out" ? decAdd(sum, c.fine) : decSub(sum, c.fine)), decStr("0"));
  const assays: Assay[] = [];
  const fineOf = (weight: DecStr, perMille: DecStr) => decStr(decMul(weight, decMul(perMille, "0.001", 4), 3));
  const coins: Coin[] = [];
  const items: GoldItem[] = [];
  const shop: (WorkshopDoc & { party_id: string })[] = [];
  const coinDocs: (CoinDoc & { coin_id: string; party_id?: string })[] = [];
  const stones: Stone[] = [];
  const platings: Plating[] = [];
  const custody: CustodyItem[] = [];
  const commitments: CommitmentItem[] = [];
  const einvoices: GoldEInvoice[] = [];
  const einvoiceWaiting: GoldEInvoiceWaiting[] = [
    {
      id: "gs-1",
      source_kind: "tag",
      doc_number: "GS-0001",
      date: today(store),
      total: iqd("1500000"),
      kind: "original",
    },
    {
      id: "gc-1",
      source_kind: "coin",
      doc_number: "CM-0001",
      date: today(store),
      total: iqd("900000"),
      kind: "original",
    },
  ];
  const custodyPhotos = new Map<string, string>();
  const partyName = (id: string) => store.parties.find((p) => p.id === id)?.name ?? null;
  const platingDocs: PlatingDoc[] = [];
  const alloys: AlloyDoc[] = [];
  const platerFees: PlaterFee[] = [];
  const prices: PriceItem[] = [];
  const sheets: Worksheet[] = [];
  const stoneDocs: (StoneDoc & { stone_id: string; tag_id?: string })[] = [];
  const stonesIn = (tag: string): { stone: string; carats: DecStr }[] => {
    const net = new Map<string, DecStr>();
    for (const d of stoneDocs) {
      if (d.tag_id !== tag || d.void) continue;
      const name = d.stone ?? "";
      const sum = net.get(name) ?? decStr("0");
      net.set(name, decStr(d.side === "set" ? decAdd(sum, d.carats) : decSub(sum, d.carats)));
    }
    return [...net].filter(([, c]) => decCmp(c, "0") > 0).map(([stone, carats]) => ({ stone, carats }));
  };
  const stoneList = (): Stone[] =>
    stones.map((s) => ({
      ...s,
      stock: stoneDocs
        .filter((d) => d.stone_id === s.id && !d.void)
        .reduce<DecStr>(
          (sum, d) =>
            decStr(
              d.side === "sell" || d.side === "use" || d.side === "set" ? decSub(sum, d.carats) : decAdd(sum, d.carats),
            ),
          decStr("0"),
        ),
    }));
  /** Stock and party counts, rebuilt from the documents that are not void. */
  const coinList = (): Coin[] =>
    coins.map((c) => {
      let stock = 0;
      const held = new Map<string, number>();
      for (const d of coinDocs) {
        if (d.coin_id !== c.id || d.void) continue;
        stock += d.side === "sell" || d.side === "deliver" ? -d.count : d.count;
        const sign = d.side === "deliver" ? 1 : d.side === "receive" ? -1 : 0;
        if (sign && d.party_id) held.set(d.party_id, (held.get(d.party_id) ?? 0) + sign * d.count);
      }
      const holders = [...held]
        .filter(([, count]) => count !== 0)
        .map(([party_id, count]) => ({
          party_id,
          party: store.parties.find((p) => p.id === party_id)?.name ?? null,
          count,
        }));
      return { ...c, stock, holders };
    });
  const checkPurity = (v: DecStr, path: string) => {
    if (decCmp(v, "0") <= 0 || decCmp(v, "1000") > 0) invalid("gold.assay.purity", path);
  };
  const account = (party: string) => {
    let metal = g.unfixed.find((u) => u.party_id === party)?.grams_21 ?? decStr("0");
    let silver = decStr("0");
    let platinum = decStr("0");
    let money = 0n;
    for (const [id, e] of effects) {
      if (e.party !== party || vouchers.find((v) => v.id === id)?.void) continue;
      metal = decStr(decAdd(metal, e.metal));
      silver = decStr(decAdd(silver, e.silver));
      platinum = decStr(decAdd(platinum, e.platinum));
      money += e.money;
    }
    return { metal, silver, platinum, money: iqd(money) };
  };
  const closingDocs = (o: ClosingOptions) =>
    o.scope === "all" && o.archive_documents
      ? vouchers.filter((v) => !archivedIds.has(v.id) && !v.void && v.date <= o.cutoff)
      : [];
  const closingTagDocs = (o: ClosingOptions) =>
    o.archive_documents || o.scope === "tags_only"
      ? tagDocs.filter(
          (d) => !archivedTagDocs.has(d.doc.number) && ((d.doc as { date?: string }).date ?? "") <= o.cutoff,
        )
      : [];
  const closingParties = () =>
    [...new Set([...effects.values()].map((e) => e.party))].filter((id) => !archivedParties.has(id));
  const closingBalanced = (id: string) => {
    const a = account(id);
    return (
      decCmp(a.metal, "0") === 0 &&
      decCmp(a.silver, "0") === 0 &&
      decCmp(a.platinum, "0") === 0 &&
      JSON.stringify(a.money) === JSON.stringify(iqd(0n))
    );
  };
  const closingPreview = (o: ClosingOptions): ClosingPreview => {
    const blocked: string[] = [];
    if (!o.cutoff) blocked.push("gold.closing.cutoff_required");
    const lastCutoff = closings.reduce((m, c) => (c.cutoff > m ? c.cutoff : m), "");
    if (o.cutoff && lastCutoff && o.cutoff <= lastCutoff) blocked.push("gold.closing.cutoff_not_after_last");
    const parties = closingParties();
    const open = parties.filter((id) => !closingBalanced(id));
    if (o.archive_parties_no_carry && open.length > 0) blocked.push("gold.closing.balance_not_zero");
    return {
      documents: closingDocs(o).length,
      tag_documents: closingTagDocs(o).length,
      parties: parties.length,
      party_balances: open.length,
      blocked,
    };
  };
  /** Weight limits in 21k grams, by party. */
  const limits = new Map<string, DecStr>();
  const making = new Map<string, Out<"gold.making.list">[number]>();
  const workLabels = {
    group: new Map<string, Out<"gold.workshop.labels">["groups"][number]>(),
    kind: new Map<string, Out<"gold.workshop.labels">["kinds"][number]>(),
  };
  const handlers: GoldHandlers = {
    "gold.workshop.labels": () => ({
      groups: [...workLabels.group.values()].sort((a, b) => a.code.localeCompare(b.code)),
      kinds: [...workLabels.kind.values()].sort((a, b) => a.code.localeCompare(b.code)),
    }),
    "gold.workshop.label_save": ({ type, id, code, name }) => {
      const set = workLabels[type];
      if ([...set.values()].some((l) => l.code === code && l.id !== id))
        throw new MockFailure(errorEnvelope("validation", "validation", { retryable: false }));
      const row = { id: id ?? `wl-${type}-${set.size + 1}-${Date.now()}`, code, name };
      set.set(row.id, row);
      return row;
    },
    "gold.workshop.label_delete": ({ type, id }) => {
      const name = workLabels[type].get(id)?.name;
      if (name && shop.some((d) => (type === "group" ? d.group : d.kind) === name))
        throw new MockFailure(errorEnvelope("validation", "validation", { retryable: false }));
      workLabels[type].delete(id);
      return { ok: true };
    },
    "gold.making.list": () => [...making.values()].sort((a, b) => a.code.localeCompare(b.code)),
    "gold.making.save": (input) => {
      const row = { ...input, id: input.id ?? `mk-${making.size + 1}-${Date.now()}` };
      if ([...making.values()].some((m) => m.code === row.code && m.id !== row.id))
        throw new MockFailure(errorEnvelope("validation", "validation", { retryable: false }));
      making.set(row.id, row);
      return row;
    },
    "gold.making.delete": ({ id }) => {
      making.delete(id);
      return { ok: true };
    },
    "gold.rate.today": () => {
      const r21 = g.rates.find((r) => r.karat === 21);
      const last = g.history.at(-1)?.sell_21 ?? 0n;
      const prev = g.history.at(-2)?.sell_21 ?? last;
      const change = prev === 0n ? 0n : ((last - prev) * 10000n) / prev;
      const sign = change < 0n ? "-" : "";
      const abs = change < 0n ? -change : change;
      return {
        date: today(store),
        karats: g.rates,
        metals: g.metalRates,
        as_of_ms: intStr(String(store.now().getTime())),
        mithqal_21: iqd(((r21 ? big(r21.sell) : 0n) * mithqalMg(store) + 500n) / 1000n),
        change_pct: decStr(`${sign}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`),
      };
    },
    "gold.rate.set": ({ karats, metals, ounce_minor }) => {
      for (const m of metals ?? []) {
        if (BigInt(m.buy_minor) > BigInt(m.sell_minor)) invalid("gold.rate.buy_above_sell", `metals.${m.metal}`);
        const next = { metal: m.metal, buy: iqd(m.buy_minor), sell: iqd(m.sell_minor) };
        const at = g.metalRates.findIndex((r) => r.metal === m.metal);
        if (at >= 0) g.metalRates[at] = next;
        else g.metalRates.push(next);
      }
      for (const k of karats) {
        const rate = g.rates.find((r) => r.karat === k.karat);
        if (!rate) continue;
        if (BigInt(k.buy_minor) > BigInt(k.sell_minor)) invalid("gold.rate.buy_above_sell", `karats.${k.karat}`);
        rate.buy = iqd(k.buy_minor);
        rate.sell = iqd(k.sell_minor);
        if (k.karat === 21) {
          const last = g.history.at(-1);
          if (last) {
            last.sell_21 = BigInt(k.sell_minor);
            last.buy_21 = BigInt(k.buy_minor);
          }
        }
      }
      if (ounce_minor !== undefined) {
        const last = g.history.at(-1);
        if (last) last.ounce = BigInt(ounce_minor);
      }
      return { ok: true };
    },
    "gold.dashboard": () => {
      const stock = new Map<Karat, { weight: string; pieces: number }>();
      for (const t of g.tags.filter((x) => x.status === "in_stock" || x.status === "consigned_in")) {
        const cur = stock.get(t.karat) ?? { weight: "0", pieces: 0 };
        stock.set(t.karat, { weight: decAdd(cur.weight, t.weight), pieces: cur.pieces + 1 });
      }
      const net = g.unfixed.reduce((s, u) => decAdd(s, u.grams_21), "0");
      return {
        stock_by_karat: ([24, 22, 21, 18] as Karat[]).map((karat) => ({
          karat,
          weight: decStr(stock.get(karat)?.weight ?? "0"),
          pieces: stock.get(karat)?.pieces ?? 0,
        })),
        sold_today_weight: decStr(g.soldToday.weight),
        sold_today_amount: iqd(g.soldToday.amount),
        unfixed_net_21: decStr(net),
        bulk_21: decStr("0"),
        rate_history: g.history.map((h) => ({
          date: h.date,
          sell_21: iqd(h.sell_21),
          buy_21: iqd(h.buy_21),
          ounce: usd(h.ounce),
        })),
      };
    },
    "gold.tag.list": () => g.tags.map((t) => ({ ...t, stones: stonesIn(t.id), has_photo: tagPhotos.has(t.id) })),
    "gold.tag.photo": ({ id }) => ({ data_url: tagPhotos.get(id) ?? null }),
    "gold.tag.set_photo": ({ id, photo }) => {
      if (!g.tags.some((t) => t.id === id)) invalid("gold.tag.not_found", "id");
      if (photo) tagPhotos.set(id, `data:${photo.content_type};base64,${photo.data_base64}`);
      else tagPhotos.delete(id);
      return { ok: true, has_photo: photo !== null };
    },
    "gold.tag.set_rfid": ({ id, rfid }) => {
      const tag = g.tags.find((t) => t.id === id);
      if (!tag) invalid("gold.tag.not_found", "id");
      const code = rfid.trim().toUpperCase();
      for (const other of g.tags.filter((t) => code && t.id !== id && t.rfid === code)) {
        if (other.status !== "sold" && other.status !== "broken") invalid("gold.tag.rfid_used", "rfid");
        other.rfid = null;
      }
      tag.rfid = code || null;
      return { ok: true };
    },
    "gold.tag.repair_start": ({ id, note }) => {
      const tag = g.tags.find((x) => x.id === id);
      if (!tag || tag.status !== "in_stock") invalid("gold.tag.not_in_stock", "id");
      tag.status = "in_repair";
      tag.repair_before = tag.weight;
      tag.repair_note = note ?? "";
      return { ok: true };
    },
    "gold.tag.repair_finish": ({ id, weight, note }) => {
      const tag = g.tags.find((x) => x.id === id);
      if (!tag || tag.status !== "in_repair") invalid("gold.tag.not_in_repair", "id");
      if (weight) tag.weight = weight;
      if (note) tag.repair_note = note;
      tag.status = "in_stock";
      return { ok: true };
    },
    "gold.tag.move": ({ tag_ids, to, person }) => {
      if (!to && !person) invalid("gold.tag.no_rows", "to");
      const picked = g.tags.filter((t) => tag_ids.includes(t.id));
      if (picked.length === 0) invalid("gold.tag.no_rows", "tag_ids");
      if (picked.some((t) => !["in_stock", "consigned_in", "label_only"].includes(t.status)))
        invalid("gold.tag.not_in_stock", "tag_ids");
      if (to) for (const t of picked) t.showcase = to;
      const number = `TM-${tagDocs.length + 1}`;
      tagDocs.unshift({
        kind: "move",
        doc: {
          id: number,
          number,
          date: new Date().toISOString().slice(0, 10),
          place: to,
          person,
          pieces: picked.length,
          missing: 0,
        },
      });
      return { id: number, number };
    },
    "gold.tag.count": ({ codes, showcase }) => {
      const there = (t: (typeof g.tags)[number]) =>
        (t.status === "in_stock" || t.status === "consigned_in") && (!showcase || t.showcase === showcase);
      const found = new Set<string>();
      const extra = [];
      for (const code of new Set(codes.map((c) => c.toUpperCase()))) {
        const t =
          g.tags.find((x) => x.tag.toUpperCase() === code) ?? g.tags.find((x) => x.rfid?.toUpperCase() === code);
        if (t && there(t)) found.add(t.id);
        else
          extra.push({
            tag: t?.tag ?? code,
            name: t?.name ?? "",
            showcase: t?.showcase ?? "",
            status: t?.status ?? ("unknown" as const),
          });
      }
      const expected = g.tags.filter(there);
      const missing = expected
        .filter((t) => !found.has(t.id))
        .map((t) => ({ tag: t.tag, name: t.name, showcase: t.showcase ?? "", status: t.status }));
      const number = `TC-${tagDocs.length + 1}`;
      tagDocs.unshift({
        kind: "count",
        doc: {
          id: number,
          number,
          date: new Date().toISOString().slice(0, 10),
          place: showcase,
          person: "",
          pieces: found.size,
          missing: missing.length,
        },
      });
      return { id: number, number, expected: expected.length, found: found.size, missing, extra };
    },
    "gold.tag.batches": () => tagBatches,
    "gold.tag.bulk_update": ({ field, op = "set", value, codes, dry_run }) => {
      const money = field === "wage_minor" || field === "stone_minor" || field === "cost_minor";
      const num = Number(value);
      if (money && (!Number.isFinite(num) || value.trim() === "")) invalid("required", "value");
      if (money && op === "div" && num === 0) invalid("validation", "value");
      let changed = 0;
      let skipped = 0;
      for (const tag of g.tags.filter((t) => t.status === "in_stock" && (!codes || codes.includes(t.tag)))) {
        if (money) {
          const key = field === "wage_minor" ? "wage" : field === "stone_minor" ? "stone" : "cost";
          const old = Number(tag[key]?.minor ?? 0);
          const next = Math.round(
            op === "set"
              ? num
              : op === "add"
                ? old + num
                : op === "sub"
                  ? old - num
                  : op === "add_pct"
                    ? old + (old * num) / 100
                    : op === "sub_pct"
                      ? old - (old * num) / 100
                      : old / num,
          );
          if (next < 0) {
            skipped += 1;
            continue;
          }
          if (next === old) continue;
          changed += 1;
          if (!dry_run) tag[key] = iqd(String(next));
        } else {
          if ((tag[field] ?? "") === value.trim()) continue;
          changed += 1;
          if (!dry_run) tag[field] = value.trim();
        }
      }
      return { ok: true, changed, skipped, dry_run: dry_run === true };
    },
    "gold.tag.docs": ({ kind }) =>
      tagDocs.filter((d) => d.kind === kind && !archivedTagDocs.has(d.doc.number)).map((d) => d.doc),
    "gold.tag.breakdown": ({ id }) => {
      const tag = g.tags.find((t) => t.id === id);
      if (!tag || (tag.status !== "in_stock" && tag.status !== "broken")) invalid("gold.tag.not_in_stock", "id");
      for (const d of stoneDocs.filter((x) => x.tag_id === id && x.side === "set" && !x.void))
        stoneDocs.unshift({ ...d, id: `stone-doc-${stoneDocs.length + 1}`, side: "unset" });
      tag.status = "broken";
      return { ok: true };
    },
    "gold.tag.intake": ({ rows, party_id, supplier_wage_minor, label_only }) => {
      if (rows.length === 0) invalid("gold.tag.no_rows", "rows");
      if (supplier_wage_minor && !party_id) invalid("gold.tag.wage_needs_supplier", "supplier_wage_minor");
      const codes = rows.map((r, i) => {
        const code = r.tag ?? `T-${String(g.tags.length + i + 1).padStart(5, "0")}`;
        if (g.tags.some((t) => t.tag === code)) invalid("gold.tag.duplicate", `rows.${i}.tag`);
        return code;
      });
      rows.forEach((r, i) => {
        const code = codes[i] ?? "";
        g.tags.push({
          id: `tag-${code}`,
          tag: code,
          name: r.name,
          category: r.category,
          karat: r.karat,
          weight: r.weight,
          wage_mode: r.wage_mode,
          wage: iqd(r.wage_minor),
          stone: iqd(r.stone_minor),
          kind: r.kind ?? "plain",
          colour: r.colour ?? "",
          size: r.size ?? "",
          showcase: r.showcase ?? "",
          section: r.section ?? "",
          maker: r.maker ?? "",
          wage_percent: (r.wage_percent ?? "0") as DecStr,
          cost: iqd(r.cost_minor ?? "0"),
          stone_weight: (r.stone_weight ?? "0") as DecStr,
          base_code: r.base_code ?? "",
          base_name: r.base_name ?? "",
          sale_code: r.sale_code ?? "",
          note: r.note ?? "",
          metal: r.metal ?? "gold",
          base_weight: (r.base_weight ?? "0") as DecStr,
          gold_pct_sale: (r.gold_pct_sale ?? "0") as DecStr,
          gold_pct_base: (r.gold_pct_base ?? "0") as DecStr,
          factor: (r.factor ?? "0") as DecStr,
          printed_price: iqd(r.printed_price_minor ?? "0"),
          base_wage: iqd(r.base_wage_minor ?? "0"),
          status: label_only ? "label_only" : "in_stock",
        });
      });
      const number = nextNumber(store, "counter", "GI-");
      if (!label_only) {
        const sum = (f: (r: (typeof rows)[number]) => number) => String(+rows.reduce((a, r) => a + f(r), 0).toFixed(3));
        tagBatches.unshift({
          id: `gi-${number}`,
          number,
          date: today(store),
          party: party_id ? partyName(party_id) : null,
          state: "posted",
          count: rows.length,
          weight: sum((r) => Number(r.weight)) as DecStr,
          fine: sum((r) => (Number(r.weight) * r.karat) / 24) as DecStr,
          wage_minor: (supplier_wage_minor ?? "0") as IntStr,
          tags: codes,
        });
      }
      return { id: `gi-${number}`, number, tags: codes };
    },
    "gold.tag.delete": ({ id }) => {
      const at = g.tags.findIndex((x) => x.id === id);
      const status = g.tags[at]?.status;
      if (status !== "in_stock" && status !== "label_only") invalid("gold.tag.sold_delete", "id");
      g.tags.splice(at, 1);
      return { ok: true };
    },
    "gold.tag.update": ({
      id,
      name,
      category,
      karat,
      weight,
      wage_mode,
      wage_minor,
      stone_minor,
      printed_price_minor,
      base_wage_minor,
      ...extra
    }) => {
      const tag = g.tags.find((t) => t.id === id);
      if (!tag || (tag.status !== "in_stock" && tag.status !== "consigned_in")) invalid("gold.tag.not_in_stock", "id");
      Object.assign(tag, {
        name,
        category,
        karat,
        weight,
        wage_mode,
        wage: iqd(wage_minor),
        stone: iqd(stone_minor),
        ...extra,
      });
      if (printed_price_minor !== undefined) tag.printed_price = iqd(printed_price_minor);
      if (base_wage_minor !== undefined) tag.base_wage = iqd(base_wage_minor);
      return { ok: true };
    },
    "gold.counter.complete": (sale) => {
      if (sale.lines.length === 0) invalid("gold.counter.no_lines", "lines");
      const rate = sale.tax_exempt ? "0" : store.settings.profile.tax_rate_pct;
      let total = 0n;
      let tax = 0n;
      let metalSum = 0n;
      let profitSum = 0n;
      for (const l of sale.lines) {
        const metal = BigInt(decMul(l.weight, l.rate_minor, 0));
        const above =
          BigInt(l.wage_minor) + BigInt(l.profit_minor ?? "0") + BigInt(l.stone_minor) - BigInt(l.discount_minor);
        metalSum += metal;
        profitSum += BigInt(l.profit_minor ?? "0");
        total += metal + above;
        if (above > 0n) tax += BigInt(vatOf(String(above), rate));
      }
      const credit = sale.trade_ins.reduce((s, t) => s + BigInt(t.value_minor), 0n);
      const paid = sale.payments.reduce((s, p) => s + BigInt(p.amount_minor), 0n);
      total += tax;
      const off = BigInt(sale.discount_minor ?? "0");
      if (off < 0n || off > total) invalid("validation", "discount_minor");
      total -= off;
      if (paid + credit < total && !sale.party_id) invalid("gold.counter.underpaid", "payments");
      let weight = g.soldToday.weight;
      for (const l of sale.lines) {
        const tag = g.tags.find((t) => t.id === l.tag_id);
        if (tag) tag.status = "sold";
        weight = decAdd(weight, l.weight);
      }
      g.soldToday = { weight, amount: g.soldToday.amount + total };
      const number = nextNumber(store, "counter", "GS-");
      // what the counter takes, less what goes back as change, is the journal's money side
      const rest = total - credit - paid;
      const change = rest < 0n && (!sale.party_id || sale.excess === "change") ? -rest : 0n;
      const onAccount = rest - (rest < 0n ? rest : 0n) + (rest < 0n && !change ? rest : 0n);
      const lines: PostLine[] = [];
      for (const p of sale.payments)
        lines.push({ code: moneyCode(p.account_id, p.method), debit: BigInt(p.amount_minor) });
      if (change > 0n) lines.push({ code: ACC.cash, credit: change });
      if (onAccount > 0n) lines.push({ code: ACC.receivable, debit: onAccount });
      if (onAccount < 0n) lines.push({ code: ACC.receivable, credit: -onAccount });
      lines.push({ code: ACC.goldStock, debit: credit });
      lines.push({ code: ACC.goldSales, debit: off });
      lines.push({ code: ACC.goldSales, credit: metalSum + profitSum });
      lines.push({ code: ACC.wage, credit: total + off - tax - metalSum - profitSum });
      lines.push({ code: ACC.tax, credit: tax });
      postJournal(store, {
        date: sale.date ? isoDate(sale.date) : today(store),
        memo: `Counter sale ${number}`,
        lines,
      });
      return { id: `gs-${number}`, number };
    },
    "gold.fixing.book": () => ({ unfixed: g.unfixed, fixings: g.fixings, consignments: g.consignments }),
    "gold.fixing.create": ({
      party_id,
      weight,
      grams_21,
      rate_minor,
      amount_minor,
      karat,
      fineness,
      close_all,
      unit,
      fx_rate,
      rate_source,
      accept_stale,
    }) => {
      const pos = g.unfixed.find((u) => u.party_id === party_id);
      if (!pos) invalid("gold.fixing.party_required", "party_id");
      const entered = weight ?? grams_21;
      const open = pos.grams_21.startsWith("-") ? pos.grams_21.slice(1) : pos.grams_21;
      // the entered weight told in 21k grams: a fineness (per mille) or a karat, 21k by default
      const pure = fineness ? decMul(fineness, "0.001", 6) : PURITY[(karat ?? 21) as Karat];
      const to21g = (w: string) => decMul(decMul(w, pure, 6), "1.142857", 3);
      let w21: string;
      if (entered === undefined || entered === "") {
        if (!close_all) invalid("gold.fixing.grams_positive", "weight");
        w21 = open;
      } else {
        if (decCmp(entered, "0") <= 0) invalid("gold.fixing.grams_positive", "weight");
        w21 = to21g(entered);
      }
      // the whole balance: told so, or within 1 mg of it
      const gap = decSub(w21, open);
      const whole = close_all === true || decCmp(gap.startsWith("-") ? gap.slice(1) : gap, "0.002") <= 0;
      if (whole) w21 = open;
      else if (decCmp(w21, open) > 0) invalid("gold.fixing.above_balance", "weight");
      const owesUs = decCmp(pos.grams_21, "0") > 0;
      pos.grams_21 = decStr(owesUs ? decSub(pos.grams_21, w21) : decAdd(pos.grams_21, w21));
      const value = BigInt(amount_minor ?? decMul(w21, rate_minor ?? "0", 0));
      if (value <= 0n) invalid("validation", "rate_minor");
      const rate = rate_minor ?? decRound(decDiv(value.toString(), w21, 6), 0);
      const number = nextNumber(store, "journal", "FX-");
      const foreignUnit = unit && unit !== "IQD" ? unit : null;
      const baseValue = foreignUnit
        ? freezeAmount(store, foreignUnit, value, today(store), fx_rate, rate_source, accept_stale, "fx")
        : value;
      postJournal(store, {
        date: today(store),
        memo: `Gold fixing ${pos.party_name}`,
        lines: owesUs
          ? [
              { code: ACC.receivable, debit: baseValue },
              { code: ACC.goldSales, credit: baseValue },
            ]
          : [
              { code: ACC.goldStock, debit: baseValue },
              { code: ACC.receivable, credit: baseValue },
            ],
      });
      const made = {
        id: `fx-${g.fixings.length + 1}`,
        date: today(store),
        party_name: pos.party_name,
        grams_21: decStr(w21),
        number,
        weight: entered ?? null,
        karat: fineness ? null : (karat ?? 21),
        fineness: fineness ?? null,
        rate: { ...iqd(rate), unit: foreignUnit ?? "IQD" },
        amount: { ...iqd(value.toString()), unit: foreignUnit ?? "IQD" },
        state: "posted",
      };
      g.fixings.unshift(made);
      fixingUndo.set(made, { pos, owesUs, w21, value: baseValue });
      return { ok: true, id: made.id, number };
    },
    // Void = a reversing journal dated today plus the open metal position restored (D11).
    "gold.fixing.void": ({ id, reason }) => {
      const fx = g.fixings.find((x) => x.id === id);
      if (!fx) invalid("required", "id");
      const undo = fixingUndo.get(fx);
      if (fx.state === "void") return { ok: true };
      if (!undo) {
        // a seeded fixing carries no ledger lines in the mock: it is only marked
        fx.state = "void";
        return { ok: true };
      }
      undo.pos.grams_21 = decStr(
        undo.owesUs ? decAdd(undo.pos.grams_21, undo.w21) : decSub(undo.pos.grams_21, undo.w21),
      );
      postJournal(store, {
        date: today(store),
        memo: `Void gold fixing ${fx.number ?? fx.id}${reason ? `: ${reason}` : ""}`,
        lines: undo.owesUs
          ? [
              { code: ACC.goldSales, debit: undo.value },
              { code: ACC.receivable, credit: undo.value },
            ]
          : [
              { code: ACC.receivable, debit: undo.value },
              { code: ACC.goldStock, credit: undo.value },
            ],
      });
      fx.state = "void";
      return { ok: true };
    },
    "gold.wholesale.list": () => g.wholesalers,
    "gold.wholesale.tx": (tx) => {
      let w = g.wholesalers.find((x) => x.id === tx.party_id);
      if (!w) {
        // A supplier with no movements yet becomes a wholesaler on its first transaction.
        const sup = store.parties.find((x) => x.id === tx.party_id && x.kind === "supplier");
        if (!sup) invalid("gold.wholesale.party_required", "party_id");
        w = { id: sup.id, name: sup.name, city: sup.city, gold_21: decStr("0"), cash: iqd(0), last_tx: today(store) };
        g.wholesalers.push(w);
      }
      if (decCmp(tx.weight, "0") <= 0) invalid("gold.wholesale.weight_positive", "weight");
      const grams = to21(tx.weight, tx.karat);
      const limit = limits.get(tx.party_id);
      if (limit && tx.direction === "issue" && !tx.over_limit_ok && decCmp(decAdd(w.gold_21, grams), limit) > 0) {
        invalid("gold.party.over_weight_limit", "party_id");
      }
      w.gold_21 = decStr(tx.direction === "issue" ? decAdd(w.gold_21, grams) : decSub(w.gold_21, grams));
      const rate = tx.tax_exempt || tx.direction !== "issue" ? "0" : store.settings.profile.tax_rate_pct;
      const wageBase =
        tx.unit && tx.unit !== "IQD" && BigInt(tx.wage_minor) > 0n
          ? freezeAmount(
              store,
              tx.unit,
              BigInt(tx.wage_minor),
              today(store),
              tx.fx_rate,
              tx.rate_source,
              tx.accept_stale,
              "wage",
            )
          : BigInt(tx.wage_minor);
      const billed = wageBase + BigInt(vatOf(wageBase.toString(), rate));
      w.cash = iqd(big(w.cash) + billed * (tx.direction === "issue" ? 1n : -1n));
      w.last_tx = today(store);
      const wageAmt = wageBase;
      const vatAmt = BigInt(vatOf(wageBase.toString(), rate));
      postJournal(store, {
        date: today(store),
        memo: `Wholesale ${tx.direction} ${w.name}`,
        lines:
          tx.direction === "issue"
            ? [
                { code: ACC.receivable, debit: wageAmt + vatAmt },
                { code: ACC.wage, credit: wageAmt },
                { code: ACC.tax, credit: vatAmt },
              ]
            : [
                { code: ACC.costOfSales, debit: wageAmt },
                { code: ACC.receivable, credit: wageAmt },
              ],
      });
      return { ok: true };
    },
    "gold.party.balance": ({ party_id }) => {
      const pos = g.unfixed.find((u) => u.party_id === party_id);
      return pos ? [{ karat: 21, weight: pos.grams_21 }] : [];
    },
    "gold.party.statement": ({ party_id }) => {
      const pos = g.unfixed.find((u) => u.party_id === party_id);
      return pos
        ? {
            lines: [
              {
                date: isoDate("2026-01-01"),
                number: "OP-1",
                kind: "opening",
                doc_id: "",
                weight: pos.grams_21,
                balance: pos.grams_21,
              },
            ],
            balance: pos.grams_21,
          }
        : { lines: [], balance: decStr("0") };
    },
    "gold.party.balances": () => g.unfixed.map((u) => ({ party_id: u.party_id, karat: 21, weight: u.grams_21 })),
    "gold.party.limit": ({ party_id }) => ({ karat: 21, weight: limits.get(party_id) ?? null }),
    "gold.party.limit_set": ({ party_id, weight }) => {
      if (weight && decCmp(weight, "0") < 0) invalid("validation", "weight");
      if (weight) limits.set(party_id, decStr(weight));
      else limits.delete(party_id);
      return { karat: 21, weight: limits.get(party_id) ?? null };
    },
    "gold.opening.post": ({ lines }) => {
      if (lines.length === 0) invalid("gold.voucher.no_lines", "lines");
      for (const [i, l] of lines.entries()) {
        if (decCmp(l.weight, "0") <= 0) invalid("gold.voucher.weight_positive", `lines.${i}.weight`);
        if (!l.metal || l.metal === "gold") continue;
        const fine = fineGrams(l.weight, l.fineness, `lines.${i}.fineness`);
        if (!l.party_id) opened[l.metal] = decStr(decAdd(opened[l.metal], fine));
      }
      const number = nextNumber(store, "journal", "J-");
      return { id: `jr-${number}`, number };
    },
    "gold.voucher.save_draft": ({ party_id, lines, note, date, header }) => {
      if (!party_id) invalid("gold.voucher.party_required", "party_id");
      if (lines.length === 0) invalid("gold.voucher.no_lines", "lines");
      for (const [i, l] of lines.entries()) {
        if (l.item_code && !items.some((x) => x.code === l.item_code))
          invalid("gold.item.unknown", `lines.${i}.item_code`);
      }
      const id = `draft-${drafts.length + 1}`;
      drafts.unshift({ id, party_id, date: date ?? today(store), lines, note: note?.trim() || null, header });
      return { id };
    },
    "gold.voucher.drafts": () =>
      drafts.map((d) => ({
        id: d.id,
        date: d.date as ReturnType<typeof isoDate>,
        party_id: d.party_id,
        party: store.parties.find((p) => p.id === d.party_id)?.name ?? null,
        kinds: d.lines.map((l) => l.kind),
        amounts: d.lines.map((l) => draftEffect(l.kind, l.amount_minor)),
        note: d.note,
      })),
    "gold.voucher.post_draft": ({ id }) => {
      const at = drafts.findIndex((d) => d.id === id);
      if (at < 0) invalid("gold.voucher.not_draft", "id");
      const d = drafts[at];
      if (!d) invalid("gold.voucher.not_draft", "id");
      const done = handlers["gold.voucher.save"]({
        party_id: d.party_id,
        lines: d.lines,
        date: d.date,
        note: d.note ?? undefined,
        header: d.header,
      });
      drafts.splice(at, 1);
      return done;
    },
    "gold.voucher.discard_draft": ({ id }) => {
      const at = drafts.findIndex((d) => d.id === id);
      if (at < 0) invalid("gold.voucher.not_draft", "id");
      drafts.splice(at, 1);
      return { ok: true };
    },
    "gold.voucher.save": ({ party_id, lines, note, tax_exempt, date, header }) => {
      if (!party_id) invalid("gold.voucher.party_required", "party_id");
      if (lines.length === 0) invalid("gold.voucher.no_lines", "lines");
      for (const [i, l] of lines.entries()) {
        if (l.item_code && !items.some((x) => x.code === l.item_code))
          invalid("gold.item.unknown", `lines.${i}.item_code`);
      }
      const net = noMetals();
      const stock = noMetals();
      let money = 0n;
      const partyName = store.parties.find((p) => p.id === party_id)?.name ?? "";
      const fileCheque = (l: (typeof lines)[number], direction: "received" | "issued"): void => {
        const at = (date as ReturnType<typeof isoDate> | undefined) || today(store);
        store.cheques.unshift({
          id: `chq-v${store.cheques.length + 1}`,
          number: (l.cheque_number ?? "").trim(),
          bank: l.cheque_bank?.trim() ?? "",
          party_name: partyName,
          amount: iqd(BigInt(l.unit && l.base_minor ? l.base_minor : (l.amount_minor ?? "0"))),
          due_date: (l.cheque_due_date as ReturnType<typeof isoDate> | undefined) || at,
          received_date: at,
          direction,
          status: direction === "received" ? "on_hand" : "issued",
          endorsed_to: "",
        });
      };
      // a «cheque back» line takes the cheque back: a held one is returned, a deposited or issued one bounces
      const giveBack = (l: (typeof lines)[number], i: number): void => {
        const c = store.cheques.find((x) => x.party_name === partyName && x.number === (l.cheque_number ?? "").trim());
        if (!c) invalid("gold.voucher.cheque_not_found", `lines.${i}.cheque_number`);
        if (c.status === "on_hand" || c.status === "bounced") c.status = "returned";
        else if (c.status === "deposited" || c.status === "endorsed" || c.status === "issued") c.status = "bounced";
        else invalid("gold.voucher.cheque_final", `lines.${i}.cheque_number`);
        money += c.direction === "received" ? big(c.amount) : -big(c.amount);
      };
      const voucherDate = (date as string | undefined) || today(store);
      const bases = lines.map((l, i) => foreignBase(store, l, i, voucherDate));
      for (const [i, l] of lines.entries()) {
        const weighed = ![
          "money_in",
          "money_out",
          "claim_money",
          "debt_money",
          "cheque_in",
          "cheque_out",
          "cheque_return",
          "note",
        ].includes(l.kind);
        if ((l.kind === "cheque_in" || l.kind === "cheque_out") && !l.cheque_number?.trim()) {
          invalid("gold.voucher.cheque_number", `lines.${i}.cheque_number`);
        }
        const unmarked = (l.metal ?? "gold") === "gold" && !l.karat && !l.fineness;
        if (weighed && (!l.weight || decCmp(l.weight, "0") <= 0 || unmarked)) {
          invalid("gold.voucher.weight_positive", `lines.${i}.weight`);
        }
        const metalWeight = decStr(decSub(l.weight ?? "0", l.tare ?? "0"));
        if (weighed && l.tare && decCmp(metalWeight, "0") <= 0) invalid("gold.voucher.tare", `lines.${i}.tare`);
        const charged = decStr(decSub(metalWeight, l.discount_weight ?? "0"));
        if (weighed && l.discount_weight && decCmp(charged, "0") <= 0) {
          invalid("gold.voucher.discount_weight", `lines.${i}.discount_weight`);
        }
        if ((l.kind === "money_in" || l.kind === "money_out") && !l.third_party_id && !l.account_id) {
          invalid("gold.voucher.account_required", `lines.${i}.account_id`);
        }
        const wage = BigInt(l.wage_minor ?? "0");
        // a foreign-currency third-party line is worth its agreed base value (the mock has no rate table)
        const amount = BigInt(l.unit && l.base_minor ? l.base_minor : (l.amount_minor ?? "0"));
        if (weighed && l.weight) {
          const key = !l.metal || l.metal === "gold" ? "metal" : l.metal;
          const fine = l.fineness
            ? fineGrams(metalWeight, l.fineness, `lines.${i}.fineness`)
            : to21(metalWeight, l.karat ?? 21);
          const out = l.kind === "gold_out" || l.kind === "sell";
          const trade = l.kind === "gold_in" || l.kind === "gold_out" || l.kind === "buy" || l.kind === "sell";
          if (trade && !l.third_party_id)
            stock[key] = decStr(out ? decSub(stock[key], fine) : decAdd(stock[key], fine));
          // a trade is settled in money, a transfer of metal changes what the party owes
          if (l.kind === "gold_in" || l.kind === "gold_out") {
            net[key] = decStr(out ? decAdd(net[key], fine) : decSub(net[key], fine));
            money += out ? wage : -wage;
            if (out && !tax_exempt) money += BigInt(vatOf(String(wage), store.settings.profile.tax_rate_pct));
          } else if (l.kind === "claim" || l.kind === "weight_gain") {
            net[key] = decStr(decAdd(net[key], fine));
          } else if (l.kind === "debt" || l.kind === "weight_loss") {
            net[key] = decStr(decSub(net[key], fine));
          } else if (l.kind === "to_weight" && l.rate_minor) {
            // the mock has no money ledger: the balance is what this voucher's lines made so far
            const value = l.amount_minor ? BigInt(l.amount_minor) : BigInt(decMul(metalWeight, l.rate_minor, 0));
            const owes = money >= 0n;
            money += owes ? -value : value;
            net[key] = decStr(owes ? decAdd(net[key], fine) : decSub(net[key], fine));
          } else if (l.rate_minor || bases[i] != null || (l.unit && (l.base_minor || l.rate))) {
            const foreign = !!l.unit && l.unit !== "IQD";
            const value =
              bases[i] ??
              (foreign
                ? BigInt(l.base_minor ?? (l.rate ? decMul(l.amount_minor ?? "0", l.rate, 0) : "0"))
                : l.amount_minor
                  ? BigInt(l.amount_minor)
                  : BigInt(decMul(charged, l.rate_minor ?? "0", 0)));
            money += out ? value : -value;
          }
        } else if (l.kind === "money_in") money -= amount;
        else if (l.kind === "money_out") money += amount;
        else if (l.kind === "cheque_in") {
          money -= amount;
          fileCheque(l, "received");
        } else if (l.kind === "cheque_out") {
          money += amount;
          fileCheque(l, "issued");
        } else if (l.kind === "cheque_return") giveBack(l, i);
        else if (l.kind === "claim_money") money += amount;
        else if (l.kind === "debt_money") money -= amount;
      }
      const id = `voucher-${vouchers.length + 1}`;
      const number = `GV-${String(vouchers.length + 1).padStart(4, "0")}`;
      postJournal(store, {
        date: (date as ReturnType<typeof isoDate> | undefined) || today(store),
        memo: `Gold voucher ${number}`,
        lines: voucherPosting(lines, tax_exempt === true, store.settings.profile.tax_rate_pct, bases),
      });
      const doc: Voucher = {
        id,
        number,
        date: (date as ReturnType<typeof isoDate> | undefined) || today(store),
        party: store.parties.find((p) => p.id === party_id)?.name ?? null,
        ...net,
        money: iqd(money),
        ...tradedOf(lines),
        lines: lines.length,
        void: false,
        note: note?.trim() || null,
        details: voucherDetails(header, lines),
      };
      vouchers.unshift(doc);
      effects.set(id, { party: party_id, ...net, money, stock });
      // RD-6: the saved document comes back in the list-row shape, like the server's reply
      return { id, number, voucher: { ...doc } };
    },
    "gold.voucher.describe": ({ id, note }) => {
      if (archivedIds.has(id)) invalid("gold.closing.archived_readonly", "id");
      const v = vouchers.find((x) => x.id === id);
      if (v) v.note = note.trim() || null;
      return { ok: true };
    },
    "gold.voucher.void": ({ id }) => {
      if (archivedIds.has(id)) invalid("gold.closing.archived_readonly", "id");
      const v = vouchers.find((x) => x.id === id);
      if (v) v.void = true;
      return { ok: true };
    },
    "gold.voucher.list": (input) => {
      const wanted = (input.number ?? "").toLowerCase();
      return vouchers.filter((v) => !archivedIds.has(v.id) && v.number.toLowerCase().includes(wanted));
    },
    "gold.closing.preview": (o) => closingPreview(o),
    "gold.closing.apply": (o) => {
      const pv = closingPreview(o);
      if (pv.blocked.length > 0) invalid(pv.blocked[0] ?? "gold.closing.blocked", "options");
      const docs = closingDocs(o);
      for (const v of docs) archivedIds.add(v.id);
      for (const d of closingTagDocs(o)) archivedTagDocs.add(d.doc.number);
      let carried = 0;
      if (o.archive_documents) {
        if (o.carry.party_balances) carried += pv.party_balances;
        // coin_codes narrows the coin carry to the chosen coins (empty = every coin); the
        // counts come from the real per-coin stock and the (coin, party) holdings.
        const chosen = coinList().filter((c) => !o.coin_codes?.length || o.coin_codes.includes(c.id));
        const stockLines = chosen.filter((c) => c.stock !== 0).length;
        const holdLines = chosen.reduce((n, c) => n + (c.holders?.length ?? 0), 0);
        for (const [k, on] of Object.entries(o.carry) as [string, boolean][]) {
          if (!on || k === "party_balances") continue;
          if (k === "coin_stock") carried += stockLines;
          else if (k === "coin_account") carried += holdLines;
          else carried += 1;
        }
      }
      if (o.archive_parties_no_carry) for (const id of closingParties()) archivedParties.add(id);
      const n = closings.length + 1;
      const rec: ClosingRecord = {
        id: `closing-${n}`,
        number: `CL-${String(n).padStart(4, "0")}`,
        date: today(store),
        cutoff: o.cutoff,
        scope: o.scope,
        archived_documents: docs.length + closingTagDocs(o).length,
        archived_parties: o.archive_parties_no_carry ? archivedParties.size : 0,
        carried_lines: carried,
      };
      closings.unshift(rec);
      return rec;
    },
    "gold.closing.list": () => closings.slice(),
    "gold.metal.stock": () => {
      let { silver, platinum } = opened;
      for (const [id, e] of effects) {
        if (vouchers.find((v) => v.id === id)?.void) continue;
        silver = decStr(decAdd(silver, e.stock.silver));
        platinum = decStr(decAdd(platinum, e.stock.platinum));
      }
      return { silver, platinum };
    },
    "gold.box.status": () =>
      ({
        to: new Date().toISOString().slice(0, 10),
        money: [
          { account_id: "cash", name: "Cash box", kind: "cash", balance: { unit: "IQD", minor: "12500000" } },
          { account_id: "bank", name: "Bank", kind: "bank", balance: { unit: "USD", minor: "420000" } },
        ],
        stock_21: "1850.4",
        bulk_21: "0",
        tags_by_karat: [
          { karat: 21, weight: "412.35", pieces: 38 },
          { karat: 18, weight: "268.9", pieces: 24 },
        ],
        owed_to_us_21: "96.25",
        we_owe_21: "310",
        money_profit: { unit: "IQD", minor: "610000" },
        money_net: { unit: "IQD", minor: "2100000" },
        gold_profit_21: "-14.2",
        rate_21: { unit: "IQD", minor: "105000" },
        result_21: "5.8",
      }) as unknown as GoldBoxStatus,
    "gold.party.account": ({ party_id }) => account(party_id),
    "gold.assay.receive": ({ party_id, weight, claimed, lab_id: rawLab, lab_party_id, lab_ref }) => {
      const lab_id = resolveLab(rawLab, lab_party_id);
      if (decCmp(weight, "0") <= 0) invalid("gold.assay.weight_positive", "weight");
      checkPurity(claimed, "claimed");
      const id = `assay-${assays.length + 1}`;
      const number = `AS-${String(assays.length + 1).padStart(4, "0")}`;
      assays.unshift({
        id,
        number,
        date: today(store),
        party: party_id ? (store.parties.find((p) => p.id === party_id)?.name ?? null) : null,
        lab: labs.find((l) => l.id === lab_id)?.name ?? null,
        lab_ref: lab_ref ?? null,
        state: "posted",
        weight,
        claimed,
        claimed_fine: fineOf(weight, claimed),
        purity: null,
        fine: null,
        loss: null,
        change: null,
      });
      return { id, number };
    },
    "gold.assay.result": ({ id, purity, weight_after, lab_ref, apply_similar, fee_minor, fee_account_id }) => {
      const a = assays.find((x) => x.id === id);
      if (!a || a.state !== "posted") invalid("gold.assay.not_waiting", "id");
      checkPurity(purity, "purity");
      const after = weight_after ?? a.weight;
      if (decCmp(after, "0") <= 0 || decCmp(after, a.weight) > 0) invalid("gold.assay.weight_after", "weight_after");
      a.state = "assayed";
      a.purity = purity;
      a.fine = fineOf(after, purity);
      a.loss = decStr(decSub(a.weight, after));
      a.change = decStr(decSub(a.fine, a.claimed_fine));
      a.lab_ref = lab_ref ?? a.lab_ref;
      if (fee_minor && BigInt(fee_minor) > 0n) {
        if (!fee_account_id) invalid("required", "fee_account_id");
        a.fee_minor = fee_minor;
      }
      let applied = 0;
      if (apply_similar && a.lab_ref?.trim()) {
        // Same lab and same lab reference, still waiting: the lab gave one result for the whole batch.
        for (const o of assays) {
          if (o.id === a.id || o.state !== "posted" || o.lab !== a.lab || o.lab_ref !== a.lab_ref) continue;
          o.state = "assayed";
          o.purity = purity;
          o.fine = fineOf(o.weight, purity);
          o.loss = decStr("0");
          o.change = decStr(decSub(o.fine, o.claimed_fine));
          applied += 1;
        }
      }
      return { ok: true, applied };
    },
    "gold.assay.void": ({ id }) => {
      const a = assays.find((x) => x.id === id);
      if (a) a.state = "void";
      return { ok: true };
    },
    "gold.assay.list": () => [...assays],
    "gold.lab.save": ({ id, name, phone, address }) => {
      if (!name.trim()) invalid("required", "name");
      const next = { id: id ?? `lab-${labs.length + 1}`, name, phone: phone ?? null, address: address ?? null };
      const at = labs.findIndex((l) => l.id === next.id);
      if (at < 0) labs.push(next);
      else labs[at] = next;
      return { id: next.id };
    },
    "gold.lab.list": () => [...labs],
    "gold.coin.save": ({
      id,
      name,
      weight,
      purity,
      buy_minor,
      sell_minor,
      hidden,
      metal,
      kind,
      coin_type,
      hide_in_split,
    }) => {
      if (!name.trim()) invalid("required", "name");
      if (decCmp(weight, "0") <= 0) invalid("gold.coin.weight", "weight");
      checkPurity(purity, "purity");
      const next: Coin = {
        id: id ?? `coin-${coins.length + 1}`,
        name: name.trim(),
        weight,
        purity,
        buy: iqd(buy_minor),
        sell: iqd(sell_minor),
        hidden: hidden ?? false,
        metal: metal ?? "gold",
        kind: kind ?? "coin",
        coin_type: coin_type ?? "",
        hide_in_split: hide_in_split ?? false,
        stock: 0,
        unit_cost: null,
        stock_value: null,
        holders: [],
      };
      const at = coins.findIndex((c) => c.id === next.id);
      if (at < 0) coins.push(next);
      else coins[at] = next;
      return { id: next.id };
    },
    "gold.coin.list": () => coinList(),
    "gold.item.save": (i) => {
      if (!i.code.trim()) invalid("gold.item.code_required", "code");
      if (!i.name.trim()) invalid("gold.item.name_required", "name");
      const old = items.find((x) => x.id === i.id);
      if (old && old.code !== i.code) invalid("gold.item.code_locked", "code");
      if (!old && items.some((x) => x.code === i.code)) invalid("gold.item.code_duplicate", "code");
      if (i.barcode && items.some((x) => x.barcode === i.barcode && x.id !== old?.id))
        invalid("gold.item.barcode_duplicate", "barcode");
      const next: GoldItem = {
        id: old?.id ?? `item-${items.length + 1}`,
        code: i.code.trim(),
        name: i.name.trim(),
        note: i.note ?? "",
        form: i.form,
        metal: i.metal ?? "gold",
        group: i.group ?? "",
        karat: i.karat ?? null,
        weight: i.weight ?? ("0" as DecStr),
        unit: i.unit ?? "piece",
        wage_mode: i.wage_mode ?? "fixed",
        wage: iqd(i.wage_minor ?? ("0" as IntStr)),
        wage_percent: i.wage_percent ?? ("0" as DecStr),
        stone_kind: i.stone_kind ?? "",
        stone_weight: i.stone_weight ?? ("0" as DecStr),
        stone: iqd(i.stone_minor ?? ("0" as IntStr)),
        maker: i.maker ?? "",
        colour: i.colour ?? "",
        size: i.size ?? "",
        tax_code: i.tax_code ?? "",
        barcode: i.barcode ?? "",
        coin_id: i.coin_id ?? null,
        has_photo: old ? itemPhotos.has(old.id) : false,
        active: i.active ?? old?.active ?? true,
        on_hand: old?.on_hand ?? 0,
        on_hand_weight: old?.on_hand_weight ?? ("0" as DecStr),
        tags: old?.tags ?? 0,
      };
      if (old) items[items.indexOf(old)] = next;
      else items.push(next);
      return { id: next.id, code: next.code };
    },
    "gold.item.set_active": ({ id, active }) => {
      const it = items.find((x) => x.id === id);
      if (!it) invalid("gold.item.unknown", "id");
      it.active = active;
      return { ok: true };
    },
    "gold.item.list": () => ({
      items: items.map((x) => ({ ...x })),
      unlinked: { tags: g.tags.filter((t) => !t.item_code).length, coins: 0 },
    }),
    "gold.item.photo": ({ id }) => ({ data_url: itemPhotos.get(id) ?? null }),
    "gold.item.set_photo": ({ id, photo }) => {
      const it = items.find((x) => x.id === id);
      if (!it) invalid("gold.item.unknown", "id");
      if (photo) itemPhotos.set(id, `data:${photo.content_type};base64,${photo.data_base64}`);
      else itemPhotos.delete(id);
      it.has_photo = photo !== null;
      return { ok: true, has_photo: it.has_photo };
    },
    "gold.item.link_tags": ({ item_code, tag_ids }) => {
      if (!items.some((x) => x.code === item_code)) invalid("gold.item.unknown", "item_code");
      let changed = 0;
      for (const t of g.tags.filter((x) => tag_ids.includes(x.id) && x.item_code !== item_code)) {
        t.item_code = item_code;
        changed += 1;
      }
      return { changed };
    },
    "gold.item.migrate": () => ({ items: 0, tags: 0, coins: 0 }),
    "gold.coin.move": ({ side, coin_id, qty, party_id, price_minor }) => {
      const coin = coinList().find((c) => c.id === coin_id);
      if (!coin) invalid("gold.coin.required", "coin_id");
      if (coin.hidden && (side === "buy" || side === "sell")) invalid("gold.coin.hidden", "coin_id");
      if (!Number.isInteger(qty) || qty <= 0) invalid("gold.coin.qty", "qty");
      if (side !== "opening" && !party_id) invalid("gold.coin.party_required", "party_id");
      if ((side === "sell" || side === "deliver") && coin.stock < qty) invalid("gold.coin.no_stock", "qty");
      const id = `coin-doc-${coinDocs.length + 1}`;
      const number = `CN-${String(coinDocs.length + 1).padStart(4, "0")}`;
      coinDocs.unshift({
        id,
        number,
        date: today(store),
        side,
        coin: coin.name,
        coin_id,
        party: store.parties.find((p) => p.id === party_id)?.name ?? null,
        party_id,
        count: qty,
        total: iqd(String(big(price_minor ?? "0") * BigInt(qty))),
        void: false,
      });
      return { id, number };
    },
    "gold.coin.void": ({ id }) => {
      const d = coinDocs.find((x) => x.id === id);
      if (d) d.void = true;
      return { ok: true };
    },
    "gold.coin.history": () => [...coinDocs],
    "gold.stone.save": ({ id, name, name_en, cut, currency, buy_minor, sell_minor, hidden }) => {
      if (!name.trim()) invalid("required", "name");
      const next: Stone = {
        id: id ?? `stone-${stones.length + 1}`,
        name: name.trim(),
        name_en: name_en ?? "",
        cut: cut ?? "",
        currency: currency ?? "",
        buy: iqd(buy_minor),
        sell: iqd(sell_minor),
        hidden: hidden ?? false,
        stock: decStr("0"),
      };
      const at = stones.findIndex((s) => s.id === next.id);
      if (at < 0) stones.push(next);
      else stones[at] = next;
      return { id: next.id };
    },
    "gold.stone.list": () => stoneList(),
    "gold.stone.move": ({
      side,
      stone_id,
      carats,
      party_id,
      price_minor,
      tag_id,
      count,
      size,
      color,
      cut,
      weight_effect,
      setting_fee_minor,
    }) => {
      const stone = stoneList().find((s) => s.id === stone_id);
      if (!stone) invalid("gold.stone.required", "stone_id");
      const trade = side === "buy" || side === "sell";
      if (stone.hidden && trade) invalid("gold.stone.hidden", "stone_id");
      if (decCmp(carats, "0") <= 0) invalid("gold.stone.carats", "carats");
      if (trade && !party_id) invalid("gold.stone.party_required", "party_id");
      if ((side === "sell" || side === "use" || side === "set") && decCmp(stone.stock, carats) < 0)
        invalid("gold.stone.no_stock", "carats");
      const id = `stone-doc-${stoneDocs.length + 1}`;
      const number = `ST-${String(stoneDocs.length + 1).padStart(4, "0")}`;
      const milli = BigInt(decMul(carats, "1000", 0));
      const price = BigInt(trade ? (price_minor ?? "0") : "0");
      stoneDocs.unshift({
        id,
        number,
        date: today(store),
        side,
        stone: stone.name,
        stone_id,
        tag_id,
        tag: g.tags.find((t) => t.id === tag_id)?.tag ?? null,
        party: trade ? (store.parties.find((p) => p.id === party_id)?.name ?? null) : null,
        carats,
        total: iqd(String((price * milli + 500n) / 1000n)),
        void: false,
        ...(count !== undefined ? { count } : {}),
        ...(size ? { size } : {}),
        ...(color ? { color } : {}),
        ...(cut ? { cut } : {}),
        ...(weight_effect ? { weight_effect } : {}),
        ...(setting_fee_minor ? { setting_fee_minor } : {}),
      });
      return { id, number };
    },
    "gold.stone.void": ({ id }) => {
      const d = stoneDocs.find((x) => x.id === id);
      if (d) d.void = true;
      return { ok: true };
    },
    "gold.stone.history": () => [...stoneDocs],
    "gold.plating.save": ({ id, name, basis, price_minor, cost_minor, hidden }) => {
      if (!name.trim()) invalid("required", "name");
      const next: Plating = {
        id: id ?? `plating-${platings.length + 1}`,
        name: name.trim(),
        basis,
        price: iqd(price_minor),
        cost: iqd(cost_minor),
        hidden: hidden ?? false,
      };
      const at = platings.findIndex((k) => k.id === next.id);
      if (at < 0) platings.push(next);
      else platings[at] = next;
      return { id: next.id };
    },
    "gold.plating.list": () => [...platings],
    "gold.alloy.save": ({ date, doc_number, lines, base, ingot, silver_share }) => {
      if (lines.length === 0) invalid("gold.error.alloy.no_lines", "lines");
      for (const l of lines) {
        if (decCmp(l.weight, "0") <= 0) invalid("gold.conversion.weight_positive", "lines");
        checkPurity(l.purity, "lines");
      }
      checkPurity(base, "base");
      checkPurity(ingot, "ingot");
      const typed = doc_number?.trim();
      if (typed && alloys.some((a) => a.number === typed)) invalid("gold.error.conversion.number_taken", "doc_number");
      const id = `alloy-${alloys.length + 1}`;
      const number = typed || `AL-${String(alloys.length + 1).padStart(4, "0")}`;
      alloys.unshift({
        id,
        number,
        date: (date ?? today(store)) as AlloyDoc["date"],
        lines,
        base,
        ingot,
        silver_share,
        total_weight: decStr(lines.reduce((sum, l) => decAdd(sum, l.weight), "0")),
      });
      return { id, number };
    },
    "gold.alloy.list": () => [...alloys],
    "gold.plater_fee.save": ({ id, plater_party_id, color, fee_minor, hidden }) => {
      const name = partyName(plater_party_id);
      if (!name) invalid("required", "plater_party_id");
      if (big(fee_minor) < 0n) invalid("gold.validation.required", "fee_minor");
      const at = platerFees.findIndex((f) => (id ? f.id === id : f.plater_id === plater_party_id && f.color === color));
      if (hidden) {
        if (at >= 0) platerFees.splice(at, 1);
        return { id: id ?? "" };
      }
      const next: PlaterFee = {
        id: platerFees[at]?.id ?? `plater-fee-${platerFees.length + 1}`,
        plater_id: plater_party_id,
        plater: name,
        color,
        fee: iqd(fee_minor),
      };
      if (at < 0) platerFees.push(next);
      else platerFees[at] = next;
      return { id: next.id };
    },
    "gold.plater_fee.list": () => [...platerFees],
    "gold.conversion.post": ({
      kind,
      account,
      lab_id: rawLab,
      lab_party_id,
      weight,
      purity,
      date,
      note,
      doc_type,
      doc_number,
      item_name,
      qty,
      packet_no,
      to_weight,
      to_purity,
      to_name,
      to_qty,
      fee_minor,
    }) => {
      const lab = resolveLab(rawLab, lab_party_id) ?? null;
      let fine: DecStr;
      if (kind === "close") {
        fine = conversionRest(lab, account);
        if (decCmp(fine, "0") === 0) invalid("gold.conversion.already_zero", "account");
        if (!note?.trim()) invalid("gold.conversion.note_required", "note");
      } else {
        if (!weight || decCmp(weight, "0") <= 0) invalid("gold.conversion.weight_positive", "weight");
        checkPurity(decStr(purity ?? "0"), "purity");
        fine = fineOf(decStr(weight ?? "0"), decStr(purity ?? "0"));
      }
      const id = `conversion-${conversions.length + 1}`;
      const typed = doc_number?.trim();
      if (typed && typed.length > 6) invalid("gold.error.conversion.number_long", "doc_number");
      if (typed && conversions.some((c) => c.number === typed))
        invalid("gold.error.conversion.number_taken", "doc_number");
      if (to_purity) checkPurity(decStr(to_purity), "to_purity");
      const number = typed || `CV-${String(conversions.length + 1).padStart(4, "0")}`;
      conversions.unshift({
        id,
        number,
        date: (date ?? today(store)) as ConversionLine["date"],
        lab_id: lab,
        lab: labs.find((l) => l.id === lab)?.name ?? null,
        account,
        kind,
        weight: decStr(kind === "close" ? "0" : (weight ?? "0")),
        purity: kind === "close" ? null : decStr(purity ?? "0"),
        fine,
        note: note ?? null,
        void: false,
        doc_type,
        item_name: item_name?.trim() || null,
        qty: qty || null,
        packet_no: packet_no?.trim() || null,
        to_weight: to_weight ? decStr(to_weight) : null,
        to_purity: to_purity ? decStr(to_purity) : null,
        to_name: to_name?.trim() || null,
        to_qty: to_qty || null,
        fee_minor: fee_minor ?? null,
      });
      return { id, number };
    },
    "gold.conversion.void": ({ id }) => {
      const line = conversions.find((c) => c.id === id);
      if (!line) invalid("required", "id");
      line.void = true;
      return { ok: true };
    },
    "gold.conversion.list": () => {
      const used = new Map(conversions.filter((c) => !c.void).map((c) => [`${c.lab_id}-${c.account}`, c]));
      return {
        balances: [...used.values()].map((c) => ({
          lab_id: c.lab_id,
          lab: c.lab,
          account: c.account,
          balance: conversionRest(c.lab_id, c.account),
        })),
        lines: [...conversions],
      };
    },
    "gold.einvoice.list": () => ({ rows: einvoices, waiting: einvoiceWaiting }),
    "gold.einvoice.queue": ({ id }) => {
      const at = einvoiceWaiting.findIndex((w) => w.id === id);
      const w = einvoiceWaiting[at];
      if (!w) invalid("einvoice.not_waiting", "id");
      einvoiceWaiting.splice(at, 1);
      const row: GoldEInvoice = {
        id: `gein-${einvoices.length + 1}`,
        source_kind: w.source_kind,
        source_id: w.id,
        doc_number: w.doc_number,
        kind: w.kind,
        tax_id: `A1B2C3${String(einvoices.length + 1).padStart(16, "0")}`,
        status: "queued",
        created_on: today(store),
        reference: "",
        message: "",
      };
      einvoices.unshift(row);
      return { row };
    },
    "gold.einvoice.payload": ({ id }) => {
      const row = einvoices.find((e) => e.id === id);
      if (!row) invalid("required", "id");
      return { file_name: `${row.doc_number}.json`, data: { header: { taxid: row.tax_id, inno: row.doc_number } } };
    },
    "gold.einvoice.set_status": ({ id, status }) => {
      const row = einvoices.find((e) => e.id === id);
      if (!row) invalid("required", "id");
      row.status = status;
      return { ok: true };
    },
    "gold.einvoice.quarterly": ({ from, to }) => ({
      from,
      to,
      rows: (["tag", "melted", "coin"] as const).map((k) => {
        const mine = einvoices.filter((e) => e.source_kind === k);
        const count = mine.length + einvoiceWaiting.filter((w) => w.source_kind === k).length;
        return {
          source_kind: k,
          count,
          weight: "0.000" as DecStr,
          total: iqd("0"),
          tax: iqd("0"),
          queued: mine.filter((e) => e.status === "queued").length,
          sent: mine.filter((e) => e.status === "sent").length,
          accepted: mine.filter((e) => e.status === "accepted").length,
          unsent: count - mine.length,
        };
      }),
    }),
    "gold.commitment.save": (input) => {
      if (!input.party_id) invalid("gold.commitment.party_required", "party_id");
      if (!input.due_date) invalid("gold.commitment.due_required", "due_date");
      if (!(Number(input.weight) > 0)) invalid("gold.commitment.weight_positive", "weight");
      if (!(BigInt(input.rate_minor) > 0n)) invalid("gold.commitment.rate_positive", "rate_minor");
      const old = commitments.find((c) => c.id === input.id);
      if (old?.settled_date) invalid("gold.commitment.settled", "id");
      const mg = BigInt(Math.round(Number(input.weight) * 1000));
      const cUnit = input.unit && input.unit !== "IQD" ? input.unit : "IQD";
      const dealAmount = (mg * BigInt(input.rate_minor) + 500n) / 1000n;
      const dealBase =
        cUnit === "IQD"
          ? dealAmount
          : freezeAmount(
              store,
              cUnit,
              dealAmount,
              input.date ?? today(store),
              input.fx_rate,
              input.rate_source,
              input.accept_stale,
              "deal",
            );
      const next: CommitmentItem = {
        id: old?.id ?? `commitment-${commitments.length + 1}`,
        date: input.date ?? today(store),
        direction: input.direction,
        party_id: input.party_id,
        party: partyName(input.party_id),
        weight: input.weight,
        karat: input.karat,
        rate: { ...iqd(input.rate_minor), unit: cUnit },
        rate_decimal: typeof input.rate === "string" && /^\d+(\.\d+)?$/.test(input.rate) ? input.rate : null,
        amount: { ...iqd(String(dealAmount)), unit: cUnit },
        base_amount: iqd(String(dealBase)),
        unit: cUnit,
        fx_rate: input.fx_rate ?? null,
        rate_source: input.fx_rate ? (input.rate_source ?? "manual") : cUnit === "IQD" ? null : "table",
        due_date: input.due_date,
        days_to_due: null,
        overdue: false,
        note: input.note ?? null,
        settled_date: null,
        settled_ref: null,
      };
      if (old) Object.assign(old, next);
      else commitments.push(next);
      return { id: next.id };
    },
    "gold.commitment.settle": ({ id, date, ref, undo }) => {
      const item = commitments.find((c) => c.id === id);
      if (!item) invalid("required", "id");
      if (undo && !item.settled_date) invalid("gold.commitment.open", "id");
      if (!undo && item.settled_date) invalid("gold.commitment.settled", "id");
      item.settled_date = undo ? null : (date ?? today(store));
      item.settled_ref = undo ? null : (ref ?? null);
      return { ok: true };
    },
    "gold.commitment.list": ({ as_of }) => {
      const now = as_of ?? today(store);
      const days = (d: string) => Math.round((Date.parse(d) - Date.parse(now)) / 86_400_000);
      return commitments
        .map((c) => ({ ...c, days_to_due: days(c.due_date), overdue: !c.settled_date && c.due_date < now }))
        .sort((a, b) => Number(!!a.settled_date) - Number(!!b.settled_date) || a.due_date.localeCompare(b.due_date));
    },
    "gold.commitment.report": ({ as_of }) => {
      const now = as_of ?? today(store);
      const open = commitments.filter((c) => !c.settled_date);
      const groups = new Map<
        string,
        { direction: CommitmentItem["direction"]; karat: number; count: number; mg: bigint; amount: bigint }
      >();
      for (const c of open) {
        const key = `${c.direction}-${c.karat}`;
        const g = groups.get(key) ?? { direction: c.direction, karat: c.karat, count: 0, mg: 0n, amount: 0n };
        g.count += 1;
        g.mg += BigInt(Math.round(Number(c.weight) * 1000));
        g.amount += BigInt((c.base_amount ?? c.amount).minor);
        groups.set(key, g);
      }
      return {
        as_of: now,
        open: open.length,
        overdue: open.filter((c) => c.due_date < now).length,
        groups: [...groups.values()]
          .sort((a, b) => a.direction.localeCompare(b.direction) || a.karat - b.karat)
          .map((g) => ({
            direction: g.direction,
            karat: g.karat,
            count: g.count,
            weight: decStr(`${g.mg / 1000n}.${String(g.mg % 1000n).padStart(3, "0")}`),
            amount: iqd(String(g.amount)),
          })),
      };
    },
    "gold.custody.save": (input) => {
      if (!input.party_id) invalid("gold.custody.party_required", "party_id");
      if (!input.name.trim()) invalid("gold.custody.name_required", "name");
      const old = custody.find((c) => c.id === input.id);
      const next: CustodyItem = {
        id: old?.id ?? `custody-${custody.length + 1}`,
        date: input.date ?? new Date().toISOString().slice(0, 10),
        kind: input.kind,
        party_id: input.party_id,
        party: partyName(input.party_id),
        name: input.name.trim(),
        code: input.code ?? null,
        qty: input.qty ?? 1,
        weight: input.weight ?? "0",
        to_party_id: input.to_party_id ?? null,
        to_party: input.to_party_id ? partyName(input.to_party_id) : null,
        note: input.note ?? null,
        settled_date: old?.settled_date ?? null,
        has_photo: old?.has_photo ?? false,
      };
      if (old) Object.assign(old, next);
      else custody.unshift(next);
      return { id: next.id };
    },
    "gold.custody.settle": ({ id, date, undo }) => {
      const item = custody.find((c) => c.id === id);
      if (!item) invalid("required", "id");
      item.settled_date = undo ? null : (date ?? new Date().toISOString().slice(0, 10));
      return { ok: true };
    },
    "gold.custody.list": () => [...custody].sort((a, b) => Number(!!a.settled_date) - Number(!!b.settled_date)),
    "gold.custody.photo": ({ id }) => ({ data_url: custodyPhotos.get(id) ?? null }),
    "gold.custody.set_photo": ({ id, photo }) => {
      const item = custody.find((c) => c.id === id);
      if (!item) invalid("required", "id");
      if (photo) custodyPhotos.set(id, `data:${photo.content_type};base64,${photo.data_base64}`);
      else custodyPhotos.delete(id);
      item.has_photo = photo !== null;
      return { ok: true, has_photo: item.has_photo };
    },
    "gold.price.save": ({ id, group, name, size, unit, buy_minor, sell_minor, hidden }) => {
      if (!name.trim()) invalid("required", "name");
      const next: PriceItem = {
        id: id ?? `price-${prices.length + 1}`,
        group,
        name: name.trim(),
        size: size ?? "",
        unit,
        buy: iqd(buy_minor ?? "0"),
        sell: iqd(sell_minor ?? "0"),
        hidden: hidden ?? false,
      };
      const at = prices.findIndex((p) => p.id === next.id);
      if (at < 0) prices.push(next);
      else prices[at] = next;
      return { id: next.id };
    },
    "gold.price.list": () => [...prices],
    // the real math lives in the server; the mock follows it closely enough for the screens
    "gold.worksheet.save": (i) => {
      if (!i.code.trim()) invalid("required", "code");
      const milli = (v: DecStr) => big(decStr(decMul(v, "1000", 0)));
      const half = (v: bigint, d: bigint) => (v + d / 2n) / d;
      const rate = g.rates.find((r) => r.karat === i.karat);
      const rateMinor = rate ? big(rate.sell.minor) : 0n;
      if (!rate && decCmp(i.weight, "0") > 0) invalid("gold.worksheet.no_rate", "karat");
      const lines = (i.lines ?? []).map((l) => {
        const item = prices.find((p) => p.id === l.item_id);
        if (!item) invalid("validation", "lines");
        const price = big(item.sell.minor);
        return {
          ...l,
          name: item.name,
          size: item.size,
          group: item.group,
          unit: item.unit,
          price_minor: intStr(price),
          total_minor: intStr(half(milli(l.qty) * price, 1000n)),
        };
      });
      const sum = (group: PriceItem["group"]) =>
        lines.filter((l) => l.group === group).reduce((a, l) => a + big(l.total_minor), 0n);
      const kind = platings.find((p) => p.id === i.plating_id);
      const plating = kind ? half(milli(i.plating_qty ?? decStr("1")) * big(kind.price.minor), 1000n) : 0n;
      const gold = half(milli(i.weight) * rateMinor, 1000n);
      const rawMaking = big(i.making_minor ?? "0");
      const making = i.making_mode === "per_gram" ? half(milli(i.weight) * rawMaking, 1000n) : rawMaking;
      const other = big(i.other_minor ?? "0");
      const pct = (base: bigint, v: string) => half(base * big(decStr(decMul(v || "0", "100", 0))), 10000n);
      const profit = pct(sum("stone") + sum("pearl") + plating + other + making, i.profit_pct ?? "0");
      const goldProfit = pct(gold, i.gold_profit_pct ?? "0");
      const raw = gold + sum("stone") + sum("pearl") + plating + other + making + profit + goldProfit;
      const step = big(i.rounding_minor ?? "0");
      const total = step > 1n ? ((raw + step - 1n) / step) * step : raw;
      const next: Worksheet = {
        id: i.id ?? `sheet-${sheets.length + 1}`,
        code: i.code,
        name: i.name,
        karat: i.karat,
        weight: i.weight,
        unit: "IQD",
        inputs: {
          lines: i.lines ?? [],
          plating_id: i.plating_id ?? null,
          plating_qty: i.plating_qty ?? null,
          other_minor: intStr(other),
          making_mode: i.making_mode,
          making_minor: intStr(rawMaking),
          profit_pct: i.profit_pct ?? "0",
          gold_profit_pct: i.gold_profit_pct ?? "0",
          rounding_minor: intStr(step),
        },
        result: {
          lines,
          stone_count: lines.filter((l) => l.group === "stone").reduce((a, l) => a + l.count, 0),
          rate_minor: intStr(rateMinor),
          gold_minor: intStr(gold),
          stones_minor: intStr(sum("stone")),
          pearls_minor: intStr(sum("pearl")),
          plating_minor: intStr(plating),
          other_minor: intStr(other),
          making_minor: intStr(making),
          profit_minor: intStr(profit),
          gold_profit_minor: intStr(goldProfit),
          rounding_minor: intStr(total - raw),
          total_minor: intStr(total),
        },
      };
      const at = sheets.findIndex((s) => s.id === next.id);
      if (at < 0) sheets.push(next);
      else sheets[at] = next;
      return { id: next.id };
    },
    "gold.worksheet.list": () => [...sheets],
    "gold.worksheet.apply": ({ id, tag_ids }) => {
      const sheet = sheets.find((s) => s.id === id);
      if (!sheet) invalid("validation", "id");
      const r = sheet.result;
      const stones = big(r.stones_minor) + big(r.pearls_minor);
      const wage = big(r.total_minor) - big(r.gold_minor) - stones;
      const picked = g.tags.filter((t) => tag_ids.includes(t.id));
      if (picked.some((t) => t.status !== "in_stock")) invalid("gold.worksheet.not_in_stock", "tag_ids");
      for (const t of picked) {
        t.wage = iqd(wage > 0n ? wage : 0n);
        t.stone = iqd(stones);
      }
      return { count: picked.length };
    },
    "gold.plating.move": ({ side, plating_id, qty, party_id, price_minor }) => {
      const kind = platings.find((k) => k.id === plating_id);
      if (!kind) invalid("gold.plating.required", "plating_id");
      if (decCmp(qty, "0") <= 0) invalid("gold.plating.qty", "qty");
      if (!party_id) invalid("gold.plating.party_required", "party_id");
      const price = BigInt(price_minor ?? (side === "sell" ? kind.price : kind.cost).minor);
      if (price <= 0n) invalid("validation", "price_minor");
      const id = `plating-doc-${platingDocs.length + 1}`;
      const number = `PL-${String(platingDocs.length + 1).padStart(4, "0")}`;
      platingDocs.unshift({
        id,
        number,
        date: today(store),
        side,
        plating: kind.name,
        party: store.parties.find((p) => p.id === party_id)?.name ?? null,
        qty,
        total: iqd(String((price * BigInt(decMul(qty, "1000", 0)) + 500n) / 1000n)),
        void: false,
      });
      return { id, number };
    },
    "gold.plating.void": ({ id }) => {
      const d = platingDocs.find((x) => x.id === id);
      if (d) d.void = true;
      return { ok: true };
    },
    "gold.plating.history": () => [...platingDocs],
    "gold.workshop.move": ({ side, party_id, weight, purity, wage_minor, group_id, kind_id }) => {
      const party = store.parties.find((p) => p.id === party_id);
      if (!party) invalid("gold.workshop.party_required", "party_id");
      if (decCmp(weight, "0") <= 0) invalid("gold.workshop.weight", "weight");
      if (decCmp(purity, "0") <= 0 || decCmp(purity, "1000") > 0) invalid("gold.assay.purity", "purity");
      const id = `shop-doc-${shop.length + 1}`;
      const number = `WS-${String(shop.length + 1).padStart(4, "0")}`;
      shop.unshift({
        id,
        number,
        date: today(store),
        side,
        party: party.name,
        party_id,
        weight,
        purity,
        wage: iqd(BigInt(side === "receive" ? (wage_minor ?? "0") : "0")),
        group: (group_id && workLabels.group.get(group_id)?.name) || null,
        kind: (kind_id && workLabels.kind.get(kind_id)?.name) || null,
        void: false,
      });
      return { id, number };
    },
    "gold.workshop.void": ({ id }) => {
      const d = shop.find((x) => x.id === id);
      if (d) d.void = true;
      return { ok: true };
    },
    "gold.workshop.list": () => {
      const held = new Map<string, number>();
      for (const d of shop) {
        if (d.void) continue;
        // 875 per mille is the 21k reference
        const grams = (Number(d.weight) * Number(d.purity)) / 875;
        held.set(d.party_id, (held.get(d.party_id) ?? 0) + (d.side === "issue" ? grams : -grams));
      }
      const craftsmen = [...held]
        .filter(([, metal]) => Math.abs(metal) >= 0.001)
        .map(([party_id, metal]) => ({
          party_id,
          party: store.parties.find((p) => p.id === party_id)?.name ?? null,
          metal: decStr(metal.toFixed(3)),
        }));
      return { craftsmen, documents: [...shop] };
    },
    "gold.settings.get": () => g.settings,
    "gold.settings.save": (settings) => {
      g.settings = settings;
      return { ok: true };
    },
  };
  return handlers;
}

/** The money a voucher moves, as journal lines against the party's receivable account. */
function safeBig(v: unknown): bigint {
  try {
    return BigInt(typeof v === "string" || typeof v === "number" || typeof v === "bigint" ? v : "0");
  } catch {
    return 0n;
  }
}

const MOCK_FOREIGN_SCALE: Record<string, number> = { IQD: 0, IRT: 0, IRR: 0 };

/**
 * The base-currency value a foreign-priced buy/sell line is frozen at, mirroring the server's
 * `rates::resolve`: a typed `rate` wins, else the newest rate-table row on or before the voucher date.
 * A table rate dated before the voucher is refused (`rate_stale`) unless the line says `accept_stale`.
 * Returns null for lines that are not priced in a foreign unit.
 */
function foreignBase(
  store: Store,
  l: In<"gold.voucher.save">["lines"][number],
  i: number,
  date: string,
): bigint | null {
  const unit = l.unit_id ?? l.unit;
  if ((l.kind !== "buy" && l.kind !== "sell") || l.third_party_id || !unit || unit === iqd(0n).unit || !l.amount_minor)
    return null;
  return freezeAmount(store, unit, BigInt(l.amount_minor), date, l.rate, l.rate_source, l.accept_stale, `lines.${i}`);
}

/** The base value of an amount told in `unit`, like the server's `rates::resolve` (typed rate, else the table). */
function freezeAmount(
  store: Store,
  unit: string,
  amount: bigint,
  date: string,
  typed: string | null | undefined,
  source: string | null | undefined,
  acceptStale: boolean | null | undefined,
  at: string,
): bigint {
  const path = `${at}.rate`;
  let rate = typed?.trim() ?? "";
  if (rate && !["manual", "table", "market", "er_api", "iran_market"].includes(source ?? "manual")) {
    invalid("money.rate_source", `${at}.rate_source`);
  }
  if (!rate) {
    const rows = store.settings.rates
      .filter((r) => r.code === unit && (!r.date || r.date <= date))
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    const row = rows[0];
    if (!row) invalid("money.rate_missing", path);
    const age = row.date ? (Date.parse(date) - Date.parse(row.date)) / 86_400_000 : 0;
    if (age > 0 && !acceptStale) {
      throw new MockFailure(errorEnvelope("rate_stale", "conflict", { retryable: false }));
    }
    rate = String(row.rate);
  }
  if (decCmp(rate, "0") <= 0) invalid("money.rate_positive", path);
  const scale = MOCK_FOREIGN_SCALE[unit] ?? 2;
  return BigInt(decMul(amount.toString(), rate, 0)) / 10n ** BigInt(scale);
}

/** Weights bought/sold and the signed money per currency, as the voucher list shows them (F40). */
function tradedOf(lines: In<"gold.voucher.save">["lines"]): Pick<Voucher, "weight_in" | "weight_out" | "by_unit"> {
  let win = 0n;
  let wout = 0n;
  const units = new Map<string, bigint>();
  for (const l of lines) {
    const w = BigInt(Math.round(Number(l.weight ?? 0) * 1000));
    if (l.kind === "buy" || l.kind === "gold_in") win += w;
    if (l.kind === "sell" || l.kind === "gold_out") wout += w;
    if (l.unit && l.amount_minor) {
      const plus = ["sell", "claim_money", "money_out", "cheque_out"].includes(l.kind);
      const minus = ["buy", "debt_money", "money_in", "cheque_in"].includes(l.kind);
      if (plus || minus) units.set(l.unit, (units.get(l.unit) ?? 0n) + (plus ? 1n : -1n) * BigInt(l.amount_minor));
    }
  }
  const g = (m: bigint) => `${m / 1000n}.${String(m % 1000n).padStart(3, "0")}`;
  return {
    weight_in: g(win) as DecStr,
    weight_out: g(wout) as DecStr,
    by_unit: [...units].filter(([, n]) => n !== 0n).map(([unit, n]) => ({ unit, minor: String(n) as IntStr })),
  };
}

function voucherPosting(
  lines: In<"gold.voucher.save">["lines"],
  exempt: boolean,
  taxRate: string,
  bases: (bigint | null)[] = [],
): PostLine[] {
  const out: PostLine[] = [];
  const owes = (amount: bigint, opposite: string): void => {
    // positive: the party owes us (receivable up); negative: we owe the party
    if (amount > 0n) out.push({ code: ACC.receivable, debit: amount }, { code: opposite, credit: amount });
    else if (amount < 0n) out.push({ code: opposite, debit: -amount }, { code: ACC.receivable, credit: -amount });
  };
  for (const [i, l] of lines.entries()) {
    if (l.third_party_id) continue;
    const wage = safeBig(l.wage_minor);
    const sells = l.kind === "gold_out" || l.kind === "sell";
    const buys = l.kind === "gold_in" || l.kind === "buy";
    if (l.kind === "money_in" || l.kind === "money_out" || l.kind === "cheque_in" || l.kind === "cheque_out") {
      const code = moneyCode(l.account_id ?? undefined, "bank");
      const amount = safeBig(l.unit && l.base_minor ? l.base_minor : l.amount_minor);
      if (l.kind === "money_in" || l.kind === "cheque_in")
        out.push({ code, debit: amount }, { code: ACC.receivable, credit: amount });
      else out.push({ code: ACC.receivable, debit: amount }, { code, credit: amount });
      continue;
    }
    if (!l.weight || !(sells || buys)) continue;
    const metal =
      bases[i] ?? (l.rate_minor ? safeBig(decMul(decStr(decSub(l.weight, l.tare ?? "0")), l.rate_minor, 0)) : 0n);
    if (l.kind === "sell" || l.kind === "buy") owes(sells ? metal : -metal, sells ? ACC.goldSales : ACC.goldStock);
    if (sells) {
      owes(wage, ACC.wage);
      if (!exempt) owes(safeBig(vatOf(String(wage), taxRate)), ACC.tax);
    } else owes(-wage, ACC.costOfSales);
  }
  return out;
}
