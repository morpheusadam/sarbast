import { decAdd, decCmp, decSub, intStr, type Item, parseUserDecimal, toUserDecimal } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, cn, Input, matchesText, NumberInput } from "@sarbast/ui-kit";
import { Minus, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { type KeyboardEvent, type RefObject, useId, useState } from "react";
import { useMoney } from "../lib";
import { discountText, lineSum, ownPrice, type ShopLine, shopLine, typedAmount } from "../shop-invoice-math";
import { SelectField, TextField, toMinor } from "../ui";
import type { Kind } from "./invoice-common";
import { QuickItemDialog } from "./quick-item";

/** The items of an invoice: one search box that adds, and a row for each thing added. */

const MOST = 30;

/** What the rows need to know about the invoice they stand on. */
export interface LineDesk {
  kind: Kind;
  unit: string;
  items: ReadonlyMap<string, Item>;
  warehouses: readonly { id: string; name: string }[];
  mainWarehouse: string;
  /** false = one tax for the whole invoice, so the rows ask for none. */
  lineTax: boolean;
  companyTax: string;
  inDoc: (minor: bigint, unit: string) => bigint | null;
}

export function priceOf(l: ShopLine, desk: LineDesk): bigint | null {
  if (l.price !== null) {
    const typed = toMinor(l.price, desk.unit);
    return typed === null ? null : BigInt(typed);
  }
  const item = desk.items.get(l.item);
  return item ? ownPrice(item, desk.kind, l.pack && !!item.pack, desk.inDoc) : null;
}

/** Every row worked out: its price, its discount (null = unreadable) and its sum. */
export function workOut(lines: readonly ShopLine[], desk: LineDesk) {
  return lines.map((l) => {
    const price = priceOf(l, desk);
    const gross = lineSum(l.qty, price, 0n).gross;
    const discount = discountText(l.discount, desk.unit, gross);
    return { l, price, discount, sum: lineSum(l.qty, price, discount ?? 0n) };
  });
}
export type LineRow = ReturnType<typeof workOut>[number];

type Field = "text" | "qty" | "price";
const FIELD_NAME = {
  text: "core.classic.invoice.line_text",
  qty: "core.classic.invoice.qty",
  price: "core.classic.invoice.price",
} as const;

/** The first empty field of the rows, in reading order. */
export function firstBlank(
  rows: readonly LineRow[],
): { key: number; field: Field; label: (typeof FIELD_NAME)[Field] } | null {
  for (const { l, price } of rows) {
    const field: Field | null = !l.words.trim()
      ? "text"
      : decCmp(parseUserDecimal(l.qty) ?? "0", "0") <= 0
        ? "qty"
        : price === null || price < 0n
          ? "price"
          : null;
    if (field) return { key: l.key, field, label: FIELD_NAME[field] };
  }
  return null;
}

export const fieldId = (form: string, key: number, field: Field) => `${form}-${key}-${field}`;

export function InvoiceLines({
  form,
  desk,
  lines,
  rows,
  rowTotal,
  total,
  onLines,
  searchRef,
  error,
  tried,
}: {
  form: string;
  desk: LineDesk;
  lines: readonly ShopLine[];
  rows: readonly LineRow[];
  /** Of one row, its tax with it. */
  rowTotal: (row: LineRow) => bigint;
  total: bigint;
  onLines: (lines: ShopLine[]) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  error: string | null;
  tried: boolean;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const [quick, setQuick] = useState(false);
  const full = (minor: bigint) => money.full({ unit: desk.unit, minor: intStr(String(minor)) });
  const nextKey = Math.max(0, ...lines.map((l) => l.key)) + 1;
  const patch = (key: number, p: Partial<ShopLine>) => onLines(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const addItem = (item: Item) => {
    const same = lines.find((l) => l.item === item.id && !l.pack);
    if (same) return patch(same.key, { qty: toUserDecimal(decAdd(parseUserDecimal(same.qty) ?? "0", "1")) });
    onLines([
      ...lines,
      shopLine(nextKey, {
        item: item.id,
        words: item.name,
        warehouse: desk.mainWarehouse,
        tax: toUserDecimal(item.tax_rate ?? desk.companyTax),
      }),
    ]);
  };
  const addWords = (words: string) => {
    onLines([...lines, shopLine(nextKey, { words, price: "", tax: toUserDecimal(desk.companyTax) })]);
    // the price is the one thing still missing
    requestAnimationFrame(() => document.getElementById(fieldId(form, nextKey, "price"))?.focus());
  };

  return (
    <section aria-label={t("core.classic.invoice.lines")} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label htmlFor={`${form}-search`} className="text-small font-medium">
          {t("core.classic.invoice.lines")} <span className="text-destructive">*</span>
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setQuick(true)}
          data-testid="invoice-quick-item"
        >
          {t("core.classic.invoice.quick_item")}
        </Button>
      </div>
      <ItemSearch id={`${form}-search`} desk={desk} inputRef={searchRef} onItem={addItem} onWords={addWords} />
      {error ? (
        <p role="alert" className="text-small text-destructive" data-testid="lines-error">
          {error}
        </p>
      ) : null}
      {rows.length ? (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <Row
              key={row.l.key}
              form={form}
              desk={desk}
              row={row}
              total={full(rowTotal(row))}
              tried={tried}
              onPatch={(p) => patch(row.l.key, p)}
              onRemove={() => onLines(lines.filter((l) => l.key !== row.l.key))}
              onEnter={() => searchRef.current?.focus()}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed p-4 text-center text-small text-muted-foreground">
          {t("core.classic.invoice.no_lines")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 p-3">
        <span className="text-small">
          {t("core.classic.invoice.count", { count: fmt.number(String(rows.length)) })}
        </span>
        <strong className="tabular-nums" aria-live="polite" data-testid="invoice-sum">
          {t("core.classic.invoice.sum", { amount: full(total) })}
        </strong>
      </div>
      <QuickItemDialog open={quick} onOpenChange={setQuick} onCreated={addItem} />
    </section>
  );
}

type Pick = { id: string; item?: Item };

function ItemSearch({
  id,
  desk,
  inputRef,
  onItem,
  onWords,
}: {
  id: string;
  desk: LineDesk;
  inputRef: RefObject<HTMLInputElement | null>;
  onItem: (item: Item) => void;
  onWords: (words: string) => void;
}) {
  const t = useT();
  const money = useMoney();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const typed = text.trim();
  const found: Item[] = [];
  if (open)
    for (const i of desk.items.values()) {
      if (found.length >= MOST) break;
      if (i.active && (!typed || matchesText(`${i.name} ${i.code} ${i.barcode}`, typed))) found.push(i);
    }
  const options: Pick[] = [...found.map((item) => ({ id: item.id, item })), ...(typed ? [{ id: "words" }] : [])];
  const active = Math.min(at, options.length - 1);
  const optionId = (n: number) => `${id}-option-${n}`;

  const take = (option: Pick | undefined) => {
    if (!option) return;
    setText("");
    setOpen(false);
    setAt(0);
    if (option.item) onItem(option.item);
    else onWords(typed);
  };
  const move = (n: number) => {
    setOpen(true);
    if (!options.length) return;
    const next = (n + options.length) % options.length;
    setAt(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(open ? active + (e.key === "ArrowDown" ? 1 : -1) : 0);
    } else if (e.key === "Enter") {
      // never the form's: Enter here only adds
      e.preventDefault();
      e.stopPropagation();
      if (open) take(options[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };
  const priceText = (i: Item) => {
    const own = ownPrice(i, desk.kind, false, desk.inDoc);
    return own === null ? "" : money.full({ unit: desk.unit, minor: intStr(String(own)) });
  };

  return (
    <div className="relative">
      <Input
        id={id}
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && options.length ? optionId(active) : undefined}
        autoComplete="off"
        placeholder={t("core.classic.invoice.search")}
        value={text}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setText(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={keys}
        className="h-11"
        data-testid="invoice-search"
      />
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label={t("core.classic.invoice.lines")}
        hidden={!open}
        className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
      >
        {open
          ? options.map((o, n) => (
              <div
                key={o.id}
                id={optionId(n)}
                role="option"
                tabIndex={-1}
                aria-selected={n === active}
                // pressing must not take the focus out of the box
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => take(o)}
                onKeyDown={() => undefined}
                className={cn(
                  "flex min-h-touch cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2",
                  n === active && "bg-accent text-accent-foreground",
                )}
              >
                <span>{o.item ? o.item.name : t("core.classic.invoice.free_add", { text: typed })}</span>
                <small className="text-caption text-muted-foreground">
                  {o.item ? (
                    <bdi>{[o.item.code, priceText(o.item)].filter(Boolean).join(" · ")}</bdi>
                  ) : (
                    t("core.classic.invoice.free_note")
                  )}
                </small>
              </div>
            ))
          : null}
        {open && !options.length ? (
          <p className="p-3 text-small text-muted-foreground">{t("core.classic.invoice.no_items")}</p>
        ) : null}
      </div>
    </div>
  );
}

function Row({
  form,
  desk,
  row: { l, price, discount, sum },
  total,
  tried,
  onPatch,
  onRemove,
  onEnter,
}: {
  form: string;
  desk: LineDesk;
  row: LineRow;
  total: string;
  tried: boolean;
  onPatch: (patch: Partial<ShopLine>) => void;
  onRemove: () => void;
  onEnter: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const detailsId = useId();
  const [wanted, setMore] = useState(() => (discount ?? 0n) > 0n);
  const badDiscount = discount === null || sum.net < 0n;
  const more = wanted || badDiscount;
  const mark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const qty = parseUserDecimal(l.qty) ?? "0";
  const step = (by: 1 | -1) => {
    const next = by > 0 ? decAdd(qty, "1") : decSub(qty, "1");
    onPatch({ qty: toUserDecimal(decCmp(next, "1") < 0 ? "1" : next) });
  };
  const keys = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    e.stopPropagation();
    onEnter();
  };
  const priceShown = l.price ?? (price === null ? "" : toUserDecimal(typedAmount(price, desk.unit)));
  return (
    <li className="flex flex-col gap-3 rounded-lg border p-3" onKeyDown={keys} data-testid="invoice-line">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={fieldId(form, l.key, "text")}
          aria-label={t("core.classic.invoice.line_text")}
          value={l.words}
          maxLength={255}
          aria-invalid={tried && !l.words.trim() ? true : undefined}
          onChange={(e) => onPatch({ words: e.target.value })}
          className="min-w-48 flex-1"
        />
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("core.classic.invoice.more_one")}
            onClick={() => step(1)}
          >
            <Plus aria-hidden />
          </Button>
          <NumberInput
            id={fieldId(form, l.key, "qty")}
            aria-label={t("core.classic.invoice.qty")}
            dir="ltr"
            inputMode="decimal"
            decimalMark={mark}
            value={l.qty}
            onValueChange={(v) => onPatch({ qty: v })}
            aria-invalid={tried && decCmp(qty, "0") <= 0 ? true : undefined}
            className="w-20 text-center"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("core.classic.invoice.less_one")}
            onClick={() => step(-1)}
          >
            <Minus aria-hidden />
          </Button>
        </div>
        <div className="w-36">
          <NumberInput
            id={fieldId(form, l.key, "price")}
            aria-label={t("core.classic.invoice.price")}
            placeholder={t("core.classic.invoice.price")}
            dir="ltr"
            inputMode="decimal"
            decimalMark={mark}
            value={priceShown}
            onValueChange={(v) => {
              if (v !== priceShown) onPatch({ price: v });
            }}
            aria-invalid={tried && price === null ? true : undefined}
          />
        </div>
        <div className="flex min-w-32 flex-col items-end">
          <strong className="tabular-nums" data-testid="line-total">
            {total}
          </strong>
          {discount ? (
            <small className="text-caption text-muted-foreground">
              {t("core.classic.invoice.line_discount", {
                amount: money.amount({ unit: desk.unit, minor: intStr(String(discount)) }),
              })}
            </small>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-expanded={more}
          aria-controls={detailsId}
          aria-label={t("core.classic.invoice.details")}
          title={t("core.classic.invoice.details")}
          onClick={() => setMore(!more)}
        >
          <SlidersHorizontal aria-hidden />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-destructive"
          aria-label={t("core.classic.invoice.line_remove")}
          title={t("core.classic.delete")}
          onClick={onRemove}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      <div id={detailsId} hidden={!more} className={more ? "grid gap-3 md:grid-cols-3" : undefined}>
        <TextField
          label={t("core.classic.invoice.discount")}
          value={l.discount}
          onChange={(v) => onPatch({ discount: v })}
          inputMode="decimal"
          noExample
          error={badDiscount ? t("core.shop.discount_bad") : null}
        />
        {l.item ? (
          <SelectField
            label={t("core.classic.warehouse_one")}
            value={l.warehouse}
            onChange={(warehouse) => onPatch({ warehouse })}
            placeholder={t("core.classic.invoice.pick_warehouse")}
            options={desk.warehouses.map((w) => ({ value: w.id, label: w.name }))}
          />
        ) : null}
        {desk.lineTax ? (
          <TextField
            label={t("core.classic.invoice.line_tax")}
            value={l.tax}
            onChange={(tax) => onPatch({ tax })}
            inputMode="decimal"
            noExample
          />
        ) : null}
      </div>
    </li>
  );
}
