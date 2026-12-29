/** The rows of the shop's own import files: goods with prices and stock, and past sales. */
import { jalaliToIso } from "../slip/slip-review";
import { parseTable } from "../screens/import-mapping";
import { foldName } from "./sentence";

/** Column order of the files; the template carries these titles in the user's language. */
export const GOODS_COLUMNS = ["name", "code", "barcode", "unit", "price", "cost", "stock"] as const;
export const SALES_COLUMNS = ["date", "customer", "goods", "qty", "price"] as const;

export type RowError = "name" | "number" | "date" | "goods";

export interface GoodsRow {
  name: string;
  code: string;
  barcode: string;
  unit: string;
  /** Plain decimals as typed, empty when the cell is empty. */
  price: string;
  cost: string;
  stock: string;
  error: RowError | null;
  cells: string[];
}

export interface SaleRow {
  date: string;
  customer: string;
  goodsId: string;
  goods: string;
  qty: string;
  price: string;
  error: RowError | null;
  cells: string[];
}

const latin = (s: string) => s.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 0xf));

/** "۲۵۰,۰۰۰" -> "250000"; null when it is not a number. */
export function plainNumber(cell: string): string | null {
  const s = latin(cell)
    .replace(/[\s,٬،]/g, "")
    .replace("٫", ".");
  if (s === "") return "";
  return /^\d+(\.\d+)?$/.test(s) ? s : null;
}

/** Data rows of a pasted or uploaded file; a first row holding the titles is skipped. */
function body(text: string, titles: readonly string[]): string[][] {
  const table = parseTable(text);
  const first = foldName(table.headers[0] ?? "");
  const all = titles.some((title) => foldName(title) === first) ? table.rows : [table.headers, ...table.rows];
  return all.filter((r) => r.some((c) => c.trim() !== ""));
}

export function goodsRows(text: string, titles: readonly string[]): GoodsRow[] {
  return body(text, titles).map((r) => {
    const cell = (i: number) => (r[i] ?? "").trim();
    const [price, cost, stock] = [4, 5, 6].map((i) => plainNumber(cell(i)));
    return {
      name: cell(0),
      code: cell(1),
      barcode: latin(cell(2)),
      unit: cell(3),
      price: price ?? "",
      cost: cost ?? "",
      stock: stock ?? "",
      cells: r,
      error: !cell(0) ? "name" : price === null || cost === null || stock === null ? "number" : null,
    };
  });
}

/** Jalali (1405/10/07) or ISO day; empty means today; null is not a day. */
export function dayOf(cell: string, today: string): string | null {
  const s = latin(cell).replace(/\//g, "-");
  if (s === "") return today;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]?.padStart(2, "0")}-${m[3]?.padStart(2, "0")}`;
  if (Number(m[1]) < 1700) return jalaliToIso(iso.replace(/-/g, "/")) || null;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

export function saleRows(
  text: string,
  titles: readonly string[],
  items: readonly { id: string; name: string; code?: string | null }[],
  today: string,
): SaleRow[] {
  return body(text, titles).map((r) => {
    const cell = (i: number) => (r[i] ?? "").trim();
    const wanted = foldName(cell(2));
    const item = items.find((i) => foldName(i.name) === wanted || (!!i.code && foldName(i.code) === wanted));
    const date = dayOf(cell(0), today);
    const qty = plainNumber(cell(3) || "1");
    const price = plainNumber(cell(4));
    return {
      date: date ?? "",
      customer: cell(1),
      goodsId: item?.id ?? "",
      goods: cell(2),
      qty: qty ?? "",
      price: price ?? "",
      cells: r,
      error: !date ? "date" : !item ? "goods" : !qty || price === null || price === "" ? "number" : null,
    };
  });
}

/** One sale per day and customer. */
export function groupSales(rows: readonly SaleRow[]): SaleRow[][] {
  const groups = new Map<string, SaleRow[]>();
  for (const row of rows) {
    const key = `${row.date}|${foldName(row.customer)}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()];
}

/** The rows not yet saved, as text for the box again. */
export const textOf = (rows: readonly { cells: string[] }[]): string => rows.map((r) => r.cells.join("\t")).join("\n");
