import {
  decAdd,
  decCmp,
  decSub,
  type Item,
  parseUserDecimal,
  toUserDecimal,
  type Warehouse,
} from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, NumberInput, useSheetPrefs } from "@sarbast/ui-kit";
import { ChevronDown, Minus, Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { useUnitName, warehouseName } from "../shop";
import type { ShopLine } from "../shop-invoice-math";
import { SelectField, TextField } from "../ui";

export interface LineErrors {
  item?: string | null;
  qty?: string | null;
  price?: string | null;
  discount?: string | null;
  seller?: string | null;
}

/** One line of the shop invoice: name, a quantity with − and +, price and total; the rest opens on demand. */
export function ShopLineRow({
  line,
  item,
  index,
  priceText,
  total,
  unit,
  warnings,
  last,
  errors,
  warehouses,
  warehouse,
  sellers,
  sellerRequired,
  taxOn,
  fieldId,
  onChange,
  onRemove,
  onDone,
}: {
  line: ShopLine;
  item: Item | undefined;
  index: number;
  /** The price as it stands: typed, or the item's own. */
  priceText: string;
  total: string;
  unit: string;
  warnings: readonly string[];
  /** What this contact paid last time, when it differs. */
  last?: { text: string; use: () => void };
  errors: LineErrors;
  warehouses: readonly Warehouse[];
  warehouse: string;
  sellers: readonly { id: string; name: string }[];
  sellerRequired: boolean;
  taxOn: boolean;
  fieldId: (name: string) => string;
  onChange: (patch: Partial<ShopLine>) => void;
  onRemove: () => void;
  /** Enter on the last field of the line. */
  onDone: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const unitName = useUnitName();
  const sheet = useSheetPrefs();
  const decimalMark = toUserDecimal("1.5").includes(",") ? "," : ".";
  const [more, setMore] = useState(false);
  const open = more || !!line.discount || !!line.tax || !!errors.discount || !!errors.seller;
  const step = (by: "1" | "-1") => {
    const now = parseUserDecimal(line.qty) ?? "0";
    const next = by === "1" ? decAdd(now, "1") : decSub(now, "1");
    if (decCmp(next, "0") > 0) onChange({ qty: toUserDecimal(next) });
  };
  const onEnter = (e: KeyboardEvent, next: () => void) => {
    if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    next();
  };
  const name = item?.name ?? line.words;
  const packed = item?.pack;
  const problem = errors.item ?? errors.qty ?? errors.price ?? errors.discount ?? errors.seller;

  return (
    <li
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3 xl:grid-cols-[minmax(0,1fr)_auto_9rem_8rem_auto]"
      data-testid={`line-${index}`}
    >
      <div className="min-w-0">
        {item ? (
          <p className="truncate font-medium">{item.name}</p>
        ) : (
          <TextField
            label={t("core.shop.words")}
            value={line.words}
            onChange={(v) => onChange({ words: v })}
            error={errors.item}
            example={t("core.example.shop_words")}
            history="invoice.words"
            testId={`line-${index}-words`}
          />
        )}
        <p className="flex flex-wrap gap-x-3 text-caption text-muted-foreground">
          {item ? (
            <span>
              {t("core.shop.in_stock", { qty: fmt.number(item.on_hand) })} {unitName(item)}
            </span>
          ) : null}
          {last ? (
            <button
              type="button"
              className="text-brand-text underline-offset-4 hover:underline"
              onClick={last.use}
              data-testid={`line-${index}-last`}
            >
              {t("core.shop.last_time", { price: last.text })}
            </button>
          ) : null}
        </p>
        {warnings.map((w) => (
          <p key={w} className="text-caption text-warning">
            {w}
          </p>
        ))}
      </div>
      <div className="flex items-center gap-1 self-start xl:col-start-5 xl:row-start-1 xl:self-center">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-expanded={open}
          aria-label={t("core.shop.line_more", { name })}
          title={t("core.shop.line_more", { name })}
          onClick={() => setMore(!open)}
          data-testid={`line-${index}-more`}
        >
          <ChevronDown aria-hidden className={open ? "rotate-180" : undefined} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("core.shop.line_remove", { name })}
          title={t("core.invoice.remove_line")}
          onClick={onRemove}
          data-testid={`line-${index}-remove`}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      <div className="col-span-2 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 md:grid-cols-[auto_minmax(0,1fr)_9rem] xl:contents">
        <div
          className="flex items-center rounded-lg border bg-background"
          role="group"
          aria-label={t("core.invoice.qty")}
        >
          <Button type="button" variant="ghost" size="icon" aria-label={t("core.shop.less")} onClick={() => step("-1")}>
            <Minus aria-hidden />
          </Button>
          <NumberInput
            id={fieldId(`${line.key}:qty`)}
            dir="ltr"
            inputMode="decimal"
            className="w-14 border-0 bg-transparent px-1 text-center font-medium shadow-none"
            aria-label={t("core.invoice.qty")}
            aria-invalid={errors.qty ? true : undefined}
            value={line.qty}
            spreadsheet={sheet.fillDown ? "number" : undefined}
            decimalMark={decimalMark}
            onFocus={(e) => e.currentTarget.select()}
            onValueChange={(v) => onChange({ qty: v })}
            onKeyDown={(e) => onEnter(e, () => document.getElementById(fieldId(`${line.key}:price`))?.focus())}
            data-testid={`line-${index}-qty`}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("core.shop.more_qty")}
            onClick={() => step("1")}
          >
            <Plus aria-hidden />
          </Button>
        </div>
        <NumberInput
          id={fieldId(`${line.key}:price`)}
          dir="ltr"
          inputMode="decimal"
          className="text-end"
          aria-label={t(line.pack ? "core.shop.pack_price" : "core.invoice.unit_price")}
          aria-invalid={errors.price ? true : undefined}
          value={priceText}
          spreadsheet={sheet.fillDown ? "money" : undefined}
          decimalMark={decimalMark}
          onFocus={(e) => e.currentTarget.select()}
          onValueChange={(v) => onChange({ price: v })}
          onKeyDown={(e) => onEnter(e, onDone)}
          data-testid={`line-${index}-price`}
        />
        <Amount value={total} unit={unit} className="justify-self-end text-end font-semibold max-md:col-span-2" />
      </div>
      {packed ? (
        <div className="col-span-full flex flex-wrap items-center gap-2 text-small" role="group">
          {([false, true] as const).map((p) => (
            <Button
              key={String(p)}
              type="button"
              size="sm"
              variant={line.pack === p ? "secondary" : "ghost"}
              aria-pressed={line.pack === p}
              onClick={() => onChange({ pack: p, price: null })}
              data-testid={`line-${index}-${p ? "pack" : "single"}`}
            >
              {p
                ? t("core.shop.by_pack", { pack: packed.label || t("core.shop.pack"), n: fmt.number(packed.size) })
                : t("core.shop.by_one", { unit: unitName(item) })}
            </Button>
          ))}
        </div>
      ) : null}
      {problem && problem !== errors.item ? (
        <p role="alert" className="col-span-full text-caption text-destructive">
          {problem}
        </p>
      ) : null}
      {open ? (
        <div className="col-span-full grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3 md:grid-cols-4">
          <TextField
            label={t("core.shop.line_discount")}
            value={line.discount}
            onChange={(v) => onChange({ discount: v })}
            error={errors.discount}
            example={t("core.example.discount")}
            history={false}
            testId={`line-${index}-discount`}
          />
          {taxOn || line.tax ? (
            <TextField
              label={t("core.shop.line_tax")}
              value={line.tax}
              onChange={(v) => onChange({ tax: v })}
              inputMode="decimal"
              dir="ltr"
              history={false}
              example={item?.tax_rate ?? t("core.example.tax_rate")}
              testId={`line-${index}-tax`}
            />
          ) : null}
          {warehouses.length > 1 && item?.tracked !== false ? (
            <SelectField
              label={t("core.shop.from_warehouse")}
              value={line.warehouse || warehouse}
              onChange={(v) => onChange({ warehouse: v })}
              options={warehouses.map((w) => ({ value: w.id, label: warehouseName(w, t) }))}
              testId={`line-${index}-warehouse`}
            />
          ) : null}
          {sellers.length > 0 || sellerRequired ? (
            <SelectField
              label={t("core.invoice.seller")}
              value={line.seller}
              onChange={(v) => onChange({ seller: v })}
              error={errors.seller}
              options={[{ value: "", label: "—" }, ...sellers.map((p) => ({ value: p.id, label: p.name }))]}
              testId={`line-${index}-seller`}
            />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
