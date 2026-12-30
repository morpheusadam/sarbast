import {
  type CoreCapabilityTable,
  type DecStr,
  decAdd,
  decCmp,
  decIsZero,
  decMul,
  decStr,
  decSub,
  type Invoice,
  type Item,
  type ItemCard,
  type ItemTrade,
  isoDate,
  type Money,
  type PriceList,
  type PriceSettings,
  type ReportCell,
  type ShopItem,
} from "@sarbast/client-core";
import { mainOf, stockAt } from "./stock-mock";
import { type Store, today } from "./store";
import { addDays, big, foldName, iqd, iso } from "./util";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Fail = (code: string, path?: string) => never;

interface Extra {
  settings: PriceSettings;
  levels: Map<string, PriceList>;
  history: (ItemCard["price_history"][number] & { item_id: string; batch: string; undone?: boolean })[];
}
const extras = new WeakMap<Store, Extra>();
function extraOf(store: Store): Extra {
  let e = extras.get(store);
  if (!e) {
    e = {
      settings: { second_name: "", third_name: "", delivery_days: 7, cover_days: 14 },
      levels: new Map(),
      history: [],
    };
    extras.set(store, e);
  }
  return e;
}

const counted = (i: Item) => !i.service && i.tracked !== false;
const isLow = (i: Item) => counted(i) && decCmp(i.reorder_level, "0") > 0 && decCmp(i.on_hand, i.reorder_level) <= 0;
const worth = (qty: DecStr, m: Money) => BigInt(decMul(qty, m.minor, 0));
const priceOf = (i: Item, list: PriceList): Money | null =>
  list === "retail" ? i.price : ((list === "wholesale" ? i.wholesale_price : i.colleague_price) ?? null);

function setPrice(i: Item, list: PriceList, m: Money | null) {
  if (list === "retail") i.price = m ?? iqd(0);
  else if (list === "wholesale") i.wholesale_price = m;
  else i.colleague_price = m;
}

function matches(i: Item, search: string | undefined) {
  const hay = foldName(`${i.name} ${i.code} ${i.barcode} ${i.category} ${i.pack?.barcode ?? ""}`);
  return foldName(search ?? "")
    .split(" ")
    .every((w) => hay.includes(w));
}

const row = (i: Item): ShopItem => ({ picture: "", ...i }) as ShopItem;

const slice = <T>(rows: T[], page: number | undefined, size: number | undefined) => {
  const n = Math.min(Math.max(size ?? 50, 1), 200);
  const from = (Math.max(page ?? 1, 1) - 1) * n;
  return rows.slice(from, from + n);
};

/** Invoice lines of one item, newest first. */
function trades(store: Store, id: string): (ItemTrade & { party_id: string })[] {
  return store.invoices
    .filter((v: Invoice) => v.status === "posted")
    .flatMap((v) =>
      v.lines
        .filter((l) => l.item_id === id)
        .map((l) => ({
          invoice_id: v.id,
          kind: v.kind,
          number: v.number,
          date: v.date,
          party_name: v.party_name,
          party_id: v.party_id,
          qty: l.qty,
          price: l.unit_price,
        })),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** The sample data writes a sale's quantity without its minus sign; the server always signs it. */
const signed = (m: { kind: string; qty: DecStr }): DecStr =>
  m.kind === "out" && !m.qty.startsWith("-") ? decStr(`-${m.qty}`) : m.qty;

function journalRows(store: Store) {
  return store.moves.map((m) => {
    const item = store.items.find((i) => i.id === m.item_id);
    const invoice = store.invoices.find((v) => v.number === m.doc_no);
    const cost = item?.cost ?? iqd(0);
    const byHand = m.kind === "adjust" && !m.counted;
    return {
      id: m.id,
      date: m.date,
      item_id: m.item_id,
      item_name: m.item_name,
      warehouse_id: m.warehouse_id ?? mainOf(store).id,
      warehouse_name: m.warehouse_name ?? mainOf(store).name,
      doc_no: m.doc_no,
      source: invoice ? "invoice" : "manual",
      note: m.note ?? "",
      invoice_id: invoice?.id ?? "",
      invoice_kind: invoice?.kind ?? "",
      kind: byHand ? (m.qty.startsWith("-") ? "out" : "in") : m.kind,
      qty: signed(m),
      unit_cost: cost,
      value: iqd(worth((m.qty.startsWith("-") ? m.qty.slice(1) : m.qty) as DecStr, cost)),
      user: "Owner",
      balance: null as DecStr | null,
    };
  });
}

/** Opening, in, out and closing of every item over a period, as the report shows them. */
export function stockMovement(store: Store, from: string, to: string): Record<string, ReportCell>[] {
  return store.items.filter(counted).flatMap((i) => {
    let after = decStr("0");
    let into = decStr("0");
    let out = decStr("0");
    let inside = decStr("0");
    for (const m of store.moves.filter((x) => x.item_id === i.id && x.kind !== "transfer")) {
      const qty = signed(m);
      if (m.date > to) after = decStr(decAdd(after, qty));
      else if (m.date >= from) {
        inside = decStr(decAdd(inside, qty));
        if (qty.startsWith("-")) out = decStr(decSub(out, qty));
        else into = decStr(decAdd(into, qty));
      }
    }
    const closing = decStr(decSub(i.on_hand, after));
    const opening = decStr(decSub(closing, inside));
    if (decIsZero(opening) && decIsZero(into) && decIsZero(out)) return [];
    return [{ code: i.code, name: i.name, opening, in: into, out, closing }];
  });
}

export function shopStockHandlers(store: Store, fail: Fail) {
  const extra = () => extraOf(store);
  const find = (id: string) => store.items.find((i) => i.id === id) ?? fail("not_found", "id");
  return {
    "core.item.query": (q: In<"core.item.query">) => {
      const level = q.party_id ? (extra().levels.get(q.party_id) ?? "retail") : null;
      const found = store.items.filter((i) => {
        const shown = q.visibility === "all" || (q.visibility === "hidden" ? !i.active : i.active);
        const stock =
          !q.stock ||
          (q.stock === "low"
            ? isLow(i)
            : q.stock === "out"
              ? counted(i) && decCmp(i.on_hand, "0") <= 0
              : counted(i) && decCmp(i.on_hand, "0") > 0);
        return (
          (!q.ids || q.ids.includes(i.id)) &&
          shown &&
          stock &&
          (!q.category || i.category === q.category) &&
          matches(i, q.search)
        );
      });
      const added = (i: Item) => Number(i.id.replace(/\D/g, ""));
      found.sort((a, b) => {
        if (q.sort === "newest") return added(b) - added(a);
        if (q.sort === "code") return a.code.localeCompare(b.code);
        if (q.sort === "stock") return decCmp(a.on_hand, b.on_hand);
        if (q.sort === "price") return Number(big(b.price) - big(a.price));
        return a.name.localeCompare(b.name, "fa");
      });
      return {
        rows: (q.ids ? found : slice(found, q.page, q.page_size)).map((i) =>
          level ? { ...row(i), party_price: priceOf(i, level) ?? i.price } : row(i),
        ),
        total: found.length,
        low: store.items.filter((i) => i.active && isLow(i)).length,
        categories: [...new Set(store.items.map((i) => i.category).filter(Boolean))].sort(),
      };
    },
    "core.item.get": ({ id }: In<"core.item.get">): ItemCard => {
      const item = find(id);
      const lines = trades(store, id);
      const buyers = new Map<string, ItemCard["buyers"][number]>();
      for (const l of lines.filter((x) => x.kind === "sale")) {
        const b = buyers.get(l.party_id);
        if (b) b.qty = decStr(decAdd(b.qty, l.qty));
        else buyers.set(l.party_id, { party_id: l.party_id, name: l.party_name, qty: l.qty, date: l.date });
      }
      return {
        ...row(item),
        last_buy: lines.find((l) => l.kind === "purchase") ?? null,
        last_sale: lines.find((l) => l.kind === "sale") ?? null,
        invoices: lines.slice(0, 50),
        stock: store.warehouses
          .map((w) => ({ warehouse_id: w.id, warehouse_name: w.name, on_hand: stockAt(store, w.id, item) }))
          .filter((s) => !decIsZero(s.on_hand)),
        buyers: [...buyers.values()],
        price_history: extra().history.filter((h) => h.item_id === id),
      };
    },
    "core.item.picture": ({ id }: In<"core.item.picture">) => ({ picture: row(find(id)).picture }),
    "core.item.delete": ({ id }: In<"core.item.delete">) => {
      const item = find(id);
      if (
        store.moves.some((m) => m.item_id === id) ||
        store.invoices.some((v) => v.lines.some((l) => l.item_id === id))
      )
        fail("item.used", "id");
      store.items.splice(store.items.indexOf(item), 1);
      return { ok: true };
    },
    "core.stock.journal": (q: In<"core.stock.journal">) => {
      let rows = journalRows(store).filter(
        (m) =>
          (!q.item_id || m.item_id === q.item_id) &&
          (!q.warehouse_id || m.warehouse_id === q.warehouse_id) &&
          (!q.kind || m.kind === q.kind) &&
          (!q.from || m.date >= q.from) &&
          (!q.to || m.date <= q.to),
      );
      rows.sort((a, b) => b.date.localeCompare(a.date));
      const item = q.item_id ? store.items.find((i) => i.id === q.item_id) : undefined;
      if (item && !q.warehouse_id && !q.kind && !q.to) {
        let left = item.on_hand;
        rows = rows.map((r) => {
          const balance = left;
          if (r.kind !== "transfer") left = decStr(decSub(left, r.qty));
          return { ...r, balance };
        });
      }
      return { rows: slice(rows, q.page, q.page_size), total: rows.length };
    },
    "core.stock.move_get": ({ id }: In<"core.stock.move_get">) => {
      const found = journalRows(store).find((m) => m.id === id) ?? fail("not_found", "id");
      return {
        ...found,
        counted: store.moves.find((m) => m.id === id)?.counted ?? null,
        item_code: store.items.find((i) => i.id === found.item_id)?.code ?? "",
        invoice_number: found.invoice_id ? found.doc_no : "",
      };
    },
    "core.warehouse.goods": (q: In<"core.warehouse.goods">) => {
      const held = store.items
        .map((i) => ({ i, qty: stockAt(store, q.id, i) }))
        .filter((x) => !decIsZero(x.qty) && matches(x.i, q.search))
        .sort((a, b) => a.i.name.localeCompare(b.i.name, "fa"));
      return {
        rows: slice(held, q.page, q.page_size).map((x) => ({ ...row(x.i), on_hand: x.qty })),
        total: held.length,
        value: iqd(held.reduce((v, x) => v + worth(x.qty, x.i.cost), 0n)),
      };
    },
    "core.warehouse.delete": ({ id }: In<"core.warehouse.delete">) => {
      const w = store.warehouses.find((x) => x.id === id) ?? fail("validation", "id");
      if (w.is_default) fail("warehouse.default", "id");
      if (
        store.moves.some((m) => m.warehouse_id === id) ||
        store.invoices.some((v) => v.warehouse_id === id) ||
        store.transfers.some((t) => t.from_id === id || t.to_id === id)
      )
        fail("warehouse.used", "id");
      store.warehouses.splice(store.warehouses.indexOf(w), 1);
      return { ok: true };
    },
    "core.barcode.assign": ({ ids }: In<"core.barcode.assign">) => {
      let n = store.items.filter((i) => /^200\d{10}$/.test(i.barcode)).length;
      let assigned = 0;
      for (const id of ids) {
        const item = find(id);
        if (item.barcode) continue;
        const body = `200${String(++n).padStart(9, "0")}`;
        const sum = [...body].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
        item.barcode = `${body}${(10 - (sum % 10)) % 10}`;
        assigned++;
      }
      return { assigned };
    },
    "core.price.settings_get": () => ({ ...extra().settings }),
    "core.price.settings_save": (input: In<"core.price.settings_save">) => {
      Object.assign(extra().settings, input);
      return { ok: true };
    },
    "core.price.levels": () => [...extra().levels].map(([party_id, level]) => ({ party_id, level })),
    "core.price.level_set": ({ party_id, level }: In<"core.price.level_set">) => {
      if (level === "retail") extra().levels.delete(party_id);
      else extra().levels.set(party_id, level);
      return { ok: true };
    },
    "core.price.bulk": (input: In<"core.price.bulk">) => {
      const value = Number(input.value);
      const step = BigInt(input.round || "1") || 1n;
      if (!Number.isFinite(value) || value === 0) fail("validation", "value");
      const batch = input.apply ? `batch-${extra().history.length + 1}` : "";
      const rows: { id: string; code: string; name: string; old: Money | null; new: Money }[] = [];
      let skipped = 0;
      for (const item of store.items) {
        if (!item.active || !matches(item, input.search)) continue;
        if (input.category && item.category !== input.category) continue;
        const base = input.from === "cost" ? item.cost : priceOf(item, input.from);
        if (!base || big(base) === 0n) {
          skipped++;
          continue;
        }
        // hundredths of a percent keep the sum in whole numbers
        const raw =
          input.mode === "percent"
            ? (big(base) * BigInt(10000 + Math.round(value * 100))) / 10000n
            : big(base) + BigInt(Math.round(value));
        const next = raw <= 0n ? 0n : ((raw + step / 2n) / step) * step;
        const old = priceOf(item, input.list);
        if (old && big(old) === next) continue;
        rows.push({ id: item.id, code: item.code, name: item.name, old, new: iqd(next) });
      }
      if (input.apply)
        for (const r of rows) {
          setPrice(find(r.id), input.list, r.new);
          extra().history.unshift({
            item_id: r.id,
            list: input.list,
            old: r.old,
            new: r.new,
            date: today(store),
            batch,
          });
        }
      return { rows: rows.slice(0, 200), changed: rows.length, skipped, batch };
    },
    "core.price.batches": () => {
      const found = new Map<
        string,
        { batch: string; list: PriceList; count: number; date: ItemCard["price_history"][number]["date"] }
      >();
      for (const h of extra().history.filter((x) => x.batch && !x.undone)) {
        const b = found.get(h.batch);
        if (b) b.count++;
        else found.set(h.batch, { batch: h.batch, list: h.list, count: 1, date: h.date });
      }
      return [...found.values()].slice(0, 10);
    },
    "core.price.undo": ({ batch }: In<"core.price.undo">) => {
      let restored = 0;
      let kept = 0;
      for (const h of extra().history.filter((x) => x.batch === batch && !x.undone)) {
        const item = find(h.item_id);
        // a price changed again since then stays
        if (priceOf(item, h.list)?.minor === h.new?.minor) {
          setPrice(item, h.list, h.old);
          restored++;
        } else kept++;
        h.undone = true;
      }
      return { restored, kept };
    },
    "core.reorder.suggest": () => {
      const { delivery_days, cover_days } = extra().settings;
      const rows = store.items
        .filter((i) => i.active && isLow(i))
        .map((i) => {
          const lines = trades(store, i.id);
          const buy = lines.find((l) => l.kind === "purchase");
          const since = iso(addDays(new Date(today(store)), -56));
          const sold = lines
            .filter((l) => l.kind === "sale" && l.date >= since)
            .reduce((s, l) => decStr(decAdd(s, l.qty)), decStr("0"));
          const target = decStr(decMul(i.reorder_level, "2", 3));
          return {
            item_id: i.id,
            code: i.code,
            name: i.name,
            unit: i.unit,
            unit_label: i.unit_label ?? "",
            on_hand: i.on_hand,
            minimum: i.reorder_level,
            sold,
            daily: decStr((Number(sold) / 56).toFixed(2)),
            by_sales: false,
            suggested: decStr(decSub(target, i.on_hand)),
            supplier_id: buy?.party_id ?? "",
            supplier_name: buy?.party_name ?? "",
            last_price: buy?.price ?? null,
          };
        })
        .sort((a, b) => b.supplier_name.localeCompare(a.supplier_name, "fa"));
      return { rows, delivery_days, cover_days, window_days: 56 };
    },
    "core.reorder.idle": ({ days }: In<"core.reorder.idle">) => {
      const span = days ?? 90;
      const since = iso(addDays(new Date(today(store)), -span));
      const rows = store.items
        .filter((i) => i.active && counted(i) && decCmp(i.on_hand, "0") > 0)
        .map((i) => {
          const last = trades(store, i.id).find((l) => l.kind === "sale");
          return {
            item_id: i.id,
            code: i.code,
            name: i.name,
            on_hand: i.on_hand,
            value: iqd(worth(i.on_hand, i.cost)),
            last_sale: last ? isoDate(last.date) : null,
          };
        })
        .filter((r) => !r.last_sale || r.last_sale < since)
        .sort((a, b) => Number(big(b.value) - big(a.value)));
      return {
        rows: rows.slice(0, 200),
        total: iqd(rows.reduce((v, r) => v + big(r.value), 0n)),
        count: rows.length,
        days: span,
      };
    },
  };
}
