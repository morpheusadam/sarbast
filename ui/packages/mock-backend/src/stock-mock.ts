import {
  type CoreCapabilityTable,
  type DecStr,
  decAdd,
  decCmp,
  decIsZero,
  decNeg,
  decStr,
  decSub,
  type Item,
  type ItemInput,
  type ShopItem,
  type StockLevel,
  type StockMove,
  type Warehouse,
} from "@sarbast/client-core";
import type { Store } from "./store";
import { today } from "./store";
import { iqd } from "./util";

type In<K extends keyof CoreCapabilityTable> = CoreCapabilityTable[K]["input"];
type Fail = (code: string, path?: string) => never;

/** The shop fields of an item input; a missing key keeps what the item has. */
export function itemExtras(input: Partial<ItemInput>, item?: Item): Partial<Item> {
  const out: Partial<Item> = {};
  if (input.service !== undefined) out.service = input.service;
  if (input.tracked !== undefined || input.service) out.tracked = !input.service && input.tracked !== false;
  if (input.description !== undefined) out.description = input.description ?? "";
  if (input.tax_rate !== undefined) out.tax_rate = input.tax_rate;
  if (input.unit_label !== undefined) out.unit_label = input.unit_label ?? "";
  if (input.wholesale_price_minor !== undefined)
    out.wholesale_price =
      input.wholesale_price_minor === null ? null : { unit: iqd(0).unit, minor: input.wholesale_price_minor };
  if (input.colleague_price_minor !== undefined)
    out.colleague_price =
      input.colleague_price_minor === null ? null : { unit: iqd(0).unit, minor: input.colleague_price_minor };
  if (input.picture !== undefined) {
    out.has_picture = Boolean(input.picture);
    (out as Partial<ShopItem>).picture = input.picture ?? "";
  }
  if (input.pack_size !== undefined)
    out.pack = input.pack_size
      ? {
          label: input.pack_label ?? item?.pack?.label ?? "",
          size: input.pack_size,
          price: input.pack_price_minor ? { unit: iqd(0).unit, minor: input.pack_price_minor } : null,
          barcode: input.pack_barcode ?? "",
        }
      : null;
  return out;
}

const key = (warehouse: string, item: string) => `${warehouse}:${item}`;
export const mainOf = (store: Store) => store.warehouses.find((w) => w.is_default) as Warehouse;

/** Stock per warehouse: the default one holds whatever the others do not. */
export function stockAt(store: Store, warehouse: string, item: Item): DecStr {
  if (warehouse !== mainOf(store).id) return store.levels.get(key(warehouse, item.id)) ?? decStr("0");
  return store.warehouses
    .filter((w) => !w.is_default)
    .reduce<DecStr>((left, w) => decStr(decSub(left, store.levels.get(key(w.id, item.id)) ?? "0")), item.on_hand);
}

export function move(
  store: Store,
  item: Item,
  warehouse: string,
  kind: StockMove["kind"],
  by: string,
  doc: string,
  date = today(store),
  counted?: DecStr,
) {
  const qty = decStr(by);
  if (kind !== "transfer") item.on_hand = decStr(decAdd(item.on_hand, qty));
  if (warehouse !== mainOf(store).id)
    store.levels.set(key(warehouse, item.id), decStr(decAdd(stockAt(store, warehouse, item), qty)));
  store.moves.unshift({
    id: `m-${store.moves.length + 1}`,
    date,
    item_id: item.id,
    item_name: item.name,
    doc_no: doc,
    kind,
    qty,
    warehouse_id: warehouse,
    warehouse_name: store.warehouses.find((w) => w.id === warehouse)?.name ?? "",
    ...(counted && { counted }),
  });
}

/** The demo shop has a back store with half of its first goods. */
export function addBackStore(store: Store) {
  store.warehouses.push({
    id: "wh-2",
    code: "W2",
    name: "انبار پشت مغازه",
    address: "",
    is_default: false,
    active: true,
    items: 0,
    value: iqd(0),
  });
  for (const item of store.items.slice(0, 6))
    if (decCmp(item.on_hand, "2") >= 0) store.levels.set(key("wh-2", item.id), decStr("2"));
}

export function openItem(store: Store, item: Item, input: Partial<ItemInput>) {
  if (input.opening_qty && !decIsZero(input.opening_qty) && item.tracked !== false)
    move(store, item, input.warehouse_id || mainOf(store).id, "in", input.opening_qty, "");
}

export function stockHandlers(store: Store, fail: Fail) {
  const find = (id: string, path: string) => store.items.find((i) => i.id === id) ?? fail("validation", path);
  const counted = (item: Item) => item.active && item.tracked !== false;
  return {
    "core.stock.moves": (q: In<"core.stock.moves">) =>
      store.moves
        .map((m) => ({
          ...m,
          warehouse_id: m.warehouse_id ?? mainOf(store).id,
          warehouse_name: m.warehouse_name ?? mainOf(store).name,
        }))
        .filter(
          (m) =>
            (!q.item_id || m.item_id === q.item_id) &&
            (!q.warehouse_id || m.warehouse_id === q.warehouse_id) &&
            (!q.from || m.date >= q.from) &&
            (!q.to || m.date <= q.to),
        )
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, q.limit ?? 80),
    "core.stock.levels": (): StockLevel[] =>
      store.warehouses.flatMap((w) =>
        store.items
          .map((i) => ({ item_id: i.id, warehouse_id: w.id, on_hand: stockAt(store, w.id, i) }))
          .filter((l) => !decIsZero(l.on_hand)),
      ),
    "core.warehouse.list": () =>
      store.warehouses.map((w) => {
        const held = store.items.map((i) => ({ i, qty: stockAt(store, w.id, i) })).filter((x) => !decIsZero(x.qty));
        // mock stock is whole numbers
        const value = held.reduce((v, x) => v + BigInt(x.i.cost.minor) * BigInt(x.qty.split(".")[0] ?? "0"), 0n);
        return { ...w, items: held.length, value: iqd(value) };
      }),
    "core.warehouse.save": (input: In<"core.warehouse.save">) => {
      const name = input.name.trim();
      if (!name) fail("validation", "name");
      if (store.warehouses.some((w) => w.id !== input.id && w.name === name)) fail("unique", "name");
      let w = store.warehouses.find((x) => x.id === input.id);
      if (!w) {
        const n = store.warehouses.length;
        w = {
          id: `wh-${n + 1}`,
          code: `WH-0${n}`,
          name,
          address: "",
          is_default: false,
          active: true,
          items: 0,
          value: iqd(0),
        };
        store.warehouses.push(w);
      }
      if (input.active === false && w.is_default) fail("warehouse.default", "active");
      if (input.active === false && store.items.some((i) => !decIsZero(stockAt(store, w.id, i))))
        fail("warehouse.has_stock", "active");
      Object.assign(w, { name, address: input.address ?? w.address, active: input.active ?? w.active });
      if (input.is_default && !w.is_default) {
        const old = mainOf(store);
        // `levels` never lists the default warehouse, so the two swap what is written down
        for (const i of store.items) {
          const rest = stockAt(store, old.id, i);
          store.levels.delete(key(w.id, i.id));
          store.levels.set(key(old.id, i.id), rest);
        }
        old.is_default = false;
        w.is_default = true;
      }
      return { id: w.id };
    },
    "core.stocktransfer.list": () => store.transfers,
    "core.stocktransfer.save": (input: In<"core.stocktransfer.save">) => {
      if (input.from_id === input.to_id) fail("transfer.same", "to_id");
      const name = (id: string) => store.warehouses.find((w) => w.id === id)?.name ?? "";
      const lines = input.lines.map((l, i) => {
        const item = find(l.item_id, `lines.${i}.item_id`);
        if (decCmp(stockAt(store, input.from_id, item), l.qty) < 0) fail("insufficient_stock", `lines.${i}.qty`);
        return { item, item_id: item.id, item_name: item.name, qty: l.qty };
      });
      const number = `TR-${String(store.transfers.length + 1).padStart(6, "0")}`;
      for (const l of lines) {
        move(store, l.item, input.from_id, "transfer", decNeg(l.qty), number);
        move(store, l.item, input.to_id, "transfer", l.qty, number);
      }
      const id = `tr-${store.transfers.length + 1}`;
      store.transfers.unshift({
        id,
        number,
        date: input.date ?? today(store),
        from_id: input.from_id,
        from_name: name(input.from_id),
        to_id: input.to_id,
        to_name: name(input.to_id),
        notes: input.notes ?? "",
        voided: false,
        lines: lines.map((l) => ({ item_id: l.item_id, item_name: l.item_name, qty: l.qty })),
      });
      return { id, number };
    },
    "core.stocktransfer.void": ({ id }: In<"core.stocktransfer.void">) => {
      const t = store.transfers.find((x) => x.id === id) ?? fail("validation", "id");
      if (!t.voided)
        for (const l of t.lines) {
          const item = find(l.item_id, "id");
          move(store, item, t.to_id, "transfer", decNeg(l.qty), t.number);
          move(store, item, t.from_id, "transfer", l.qty, t.number);
        }
      t.voided = true;
      return { ok: true };
    },
    "core.stockcount.get": (q: In<"core.stockcount.get">) => {
      const warehouse = q.warehouse_id || mainOf(store).id;
      return {
        id: "sc-1",
        date: today(store),
        status: "open" as const,
        warehouse_id: warehouse,
        lines: store.items.filter(counted).map((i) => ({
          item_id: i.id,
          code: i.code,
          name: i.name,
          unit: i.unit,
          expected: stockAt(store, warehouse, i),
          counted: store.counted.has(key(warehouse, i.id))
            ? decStr(store.counted.get(key(warehouse, i.id)) ?? "0")
            : null,
        })),
      };
    },
    "core.stockcount.save": ({ lines, post, warehouse_id }: In<"core.stockcount.save">) => {
      const warehouse = warehouse_id || mainOf(store).id;
      for (const l of lines) {
        if (l.counted === null) store.counted.delete(key(warehouse, l.item_id));
        else store.counted.set(key(warehouse, l.item_id), l.counted);
      }
      if (!post) return { ok: true };
      let items = 0;
      for (const item of store.items) {
        const qty = store.counted.get(key(warehouse, item.id));
        if (qty === undefined) continue;
        store.counted.delete(key(warehouse, item.id));
        items++;
        const diff = decSub(qty, stockAt(store, warehouse, item));
        if (!decIsZero(diff))
          move(store, item, warehouse, "adjust", diff, `SC-${today(store)}`, today(store), decStr(qty));
      }
      logCount(store, warehouse, "", items);
      return { ok: true };
    },
    "core.stockcount.list": () => store.stockCounts,
    "core.stockcount.quick": (input: In<"core.stockcount.quick">) => {
      const item = find(input.item_id, "item_id");
      const warehouse = input.warehouse_id || mainOf(store).id;
      const change = input.counted
        ? decSub(input.counted, stockAt(store, warehouse, item))
        : (input.change ?? decStr("0"));
      if (decIsZero(change)) fail("validation", "change");
      if (decCmp(decAdd(stockAt(store, warehouse, item), change), "0") < 0) fail("insufficient_stock", "change");
      move(store, item, warehouse, "adjust", change, `SC-${today(store)}`, input.date, input.counted);
      const made = store.moves[0];
      if (made && input.reason) made.note = input.reason;
      logCount(store, warehouse, input.reason ?? "", 1);
      return { ok: true, id: made?.id ?? "", number: made?.doc_no ?? "" };
    },
  };
}

function logCount(store: Store, warehouse: string, reason: string, items: number) {
  store.stockCounts.unshift({
    id: `sc-${store.stockCounts.length + 2}`,
    date: today(store),
    warehouse_id: warehouse,
    warehouse_name: store.warehouses.find((w) => w.id === warehouse)?.name ?? "",
    reason,
    items,
  });
}
