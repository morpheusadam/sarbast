import {
  type DecStr,
  decCmp,
  decStr,
  type IntStr,
  intStr,
  type Item,
  type ItemInput,
  parseUserDecimal,
  type ShopItem,
  toUserDecimal,
} from "@sarbast/client-core";
import { baseUnit, dirOf, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  matchKey,
  PhotoField,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Textarea,
  useToast,
} from "@sarbast/ui-kit";
import { ChevronDown } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { AttachmentsPanel } from "../attachments/attachments-panel";
import { CurrencyPicker } from "../fx";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors } from "../lib";
import { ITEM_UNITS } from "../shop";
import { useSeesCost } from "./staff";
import { amountError, plainAmount, TextField, toMinor } from "../ui";
import { smallPicture, usePriceNames } from "./shop-common";
import { WarehousePicker } from "./warehouses";

const decText = (v: DecStr | null | undefined) => (v ? toUserDecimal(v) : "");

/** A labelled group that opens on demand; it starts open when it holds something. */
function More({ label, open, children }: { label: string; open: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group rounded-lg border md:col-span-2">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 font-medium hover:bg-muted">
        {label}
        <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="grid gap-4 p-3 md:grid-cols-2">{children}</div>
    </details>
  );
}

/**
 * New or edited item in the Sales & Inventory edition: what a shop needs every day first (name,
 * prices, unit, how many there are), the rest under "more". The code may stay empty; the server
 * gives the next one.
 */
export function ShopItemPanel({
  item,
  initialName = "",
  initialBarcode = "",
  onClose,
  onCreated,
}: {
  item?: Item;
  initialName?: string;
  initialBarcode?: string;
  onClose: () => void;
  onCreated?: (item: Item) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const notesId = useId();
  const create = useCoreMutation("core.item.create");
  const update = useCoreMutation("core.item.update");
  const seesCost = useSeesCost();
  const server = useFieldErrors(create.error ?? update.error);
  const itemList = useCoreQuery("core.item.list", {}).data ?? [];
  // the storekeeper has no money screens; the price is then in the shop's own currency or the item's
  const accounts = useCoreQuery("core.money.accounts", {}, seesCost).data ?? [];
  const categories = [...new Set(itemList.map((i) => i.category).filter(Boolean))];
  const units = ITEM_UNITS.map((u) => ({ unit: u, name: t(`core.unit.${u}`) }));
  const ownUnits = [...new Set(itemList.map((i) => i.unit_label ?? "").filter(Boolean))];
  const base = baseUnit();
  const price = (m: { unit: string; minor: string } | null | undefined) => (m ? toUserDecimal(plainAmount(m)) : "");
  const [f, setF] = useState({
    name: item?.name ?? initialName,
    service: item?.service ?? false,
    tracked: item?.tracked ?? true,
    price: price(item?.price),
    priceUnit: item?.price.unit ?? base,
    // an existing item shows its buy price only when it is in the base currency; the field writes base money
    cost: item && item.cost.unit === base && item.cost.minor !== "0" ? price(item.cost) : "",
    costUnit: base,
    unit: item ? item.unit_label || t(`core.unit.${item.unit}`) : t("core.unit.piece"),
    opening: "",
    warehouse: "",
    barcode: item?.barcode ?? initialBarcode,
    category: item?.category ?? "",
    code: item?.code ?? "",
    reorder: item && decCmp(item.reorder_level, "0") > 0 ? toUserDecimal(item.reorder_level) : "",
    tax: decText(item?.tax_rate),
    wholesale: price(item?.wholesale_price),
    packLabel: item?.pack?.label ?? "",
    packSize: decText(item?.pack?.size),
    packPrice: price(item?.pack?.price),
    packBarcode: item?.pack?.barcode ?? "",
    description: item?.description ?? "",
    active: item?.active ?? true,
  });
  const [tried, setTried] = useState(false);
  const names = usePriceNames();
  const [colleague, setColleague] = useState(price(item?.colleague_price));
  // undefined: the picture was not touched, so it is not sent
  const [picture, setPicture] = useState<string>();
  const [firstCost] = useState(f.cost);
  const shownPicture = picture ?? (item as ShopItem | undefined)?.picture ?? "";
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  const badMoney = (text: string, unit: string) => {
    const key = text.trim() ? amountError(text, unit, true) : null;
    return key ? t(key) : null;
  };
  const badNumber = (text: string, max?: string) => {
    if (!text.trim()) return null;
    const v = parseUserDecimal(text);
    const ok = v !== null && decCmp(v, "0") >= 0 && (!max || decCmp(v, max) <= 0);
    return ok ? null : t("core.validation.number");
  };
  const packNeedsSize = Boolean(f.packLabel.trim() || f.packPrice.trim() || f.packBarcode.trim()) && !f.packSize.trim();
  const errors = {
    name: f.name.trim() ? null : t("core.error.item.name_required"),
    price: badMoney(f.price, f.priceUnit),
    cost: badMoney(f.cost, f.costUnit),
    opening: badNumber(f.opening),
    reorder: badNumber(f.reorder),
    tax: badNumber(f.tax, "100"),
    wholesale: badMoney(f.wholesale, f.priceUnit),
    colleague: badMoney(colleague, f.priceUnit),
    packPrice: badMoney(f.packPrice, f.priceUnit),
    packSize: packNeedsSize ? t("core.validation.required") : badNumber(f.packSize),
  };
  const shown = (k: keyof typeof errors) => (tried ? errors[k] : null);

  const save = () => {
    setTried(true);
    if (create.isPending || update.isPending || Object.values(errors).some(Boolean)) return;
    const minor = (text: string, unit: string): IntStr | null => (text.trim() ? toMinor(text, unit) : null);
    const dec = (text: string): DecStr | null => {
      const v = text.trim() ? parseUserDecimal(text) : null;
      return v === null ? null : decStr(v);
    };
    const known = units.find((u) => u.name === f.unit.trim());
    const ownUnit = known || !f.unit.trim() ? null : f.unit.trim();
    const input: ItemInput = {
      name: f.name.trim(),
      code: f.code.trim(),
      category: f.category.trim(),
      // a word of the shop's own keeps the base unit the item already has
      unit: known?.unit ?? item?.unit ?? "piece",
      unit_label: ownUnit,
      price_minor: minor(f.price, f.priceUnit) ?? intStr("0"),
      cost_minor: minor(f.cost, f.costUnit) ?? intStr("0"),
      reorder_level: dec(f.reorder) ?? decStr("0"),
      barcode: f.barcode.trim(),
      service: f.service,
      tracked: !f.service && f.tracked,
      description: f.description.trim() || null,
      tax_rate: dec(f.tax),
      wholesale_price_minor: minor(f.wholesale, f.priceUnit),
      colleague_price_minor: minor(colleague, f.priceUnit),
      ...(picture === undefined ? {} : { picture }),
      pack_label: f.packLabel.trim() || null,
      pack_size: dec(f.packSize),
      pack_price_minor: minor(f.packPrice, f.priceUnit),
      pack_barcode: f.packBarcode.trim() || null,
      ...(item || f.priceUnit !== base ? { price_unit: f.priceUnit !== base ? f.priceUnit : "" } : {}),
      ...(!item && f.costUnit !== base ? { cost_unit: f.costUnit } : {}),
    };
    const buyPrice = seesCost && !counted && f.cost !== firstCost ? minor(f.cost, base) : null;
    const done = (key: "core.item.created_toast" | "core.item.saved_toast") => (saved: Item) => {
      toast.add({ title: t(key, { name: saved.name }), type: "success" });
      onCreated?.(saved);
      onClose();
    };
    const onError = (e: Parameters<typeof errorText>[0]) => toast.add({ title: errorText(e), type: "error" });
    if (item)
      update.mutate(
        { ...input, id: item.id, active: f.active, ...(buyPrice ? { buy_price_minor: buyPrice } : {}) },
        { onSuccess: done("core.item.saved_toast"), onError },
      );
    else
      create.mutate(
        { ...input, opening_qty: dec(f.opening), warehouse_id: f.warehouse || null },
        { onSuccess: done("core.item.created_toast"), onError },
      );
  };

  // The panel can sit above a form with its own shortcuts, so its events stay inside it.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    save();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") return;
    e.stopPropagation();
    if (matchKey(e, "save") || e.key === "F6") {
      e.preventDefault();
      save();
    }
  };
  const counted = !f.service && f.tracked;
  const packPart = Boolean(item?.pack || item?.wholesale_price || item?.colleague_price);
  const packErrors = tried && Boolean(errors.wholesale || errors.colleague || errors.packPrice || errors.packSize);
  const moreErrors = tried && Boolean(errors.tax || errors.reorder || server.code);

  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent
        dir={dirOf(locale)}
        side={dirOf(locale) === "rtl" ? "left" : "right"}
        closeLabel={t("kit.close")}
        className="gap-0 overflow-y-auto data-[side=left]:w-full data-[side=left]:md:max-w-xl data-[side=right]:w-full data-[side=right]:md:max-w-xl"
        data-testid="item-dialog"
      >
        <form onSubmit={submit} onKeyDown={onKeyDown} className="flex min-h-full flex-col" noValidate>
          <SheetHeader>
            <SheetTitle>{t(item ? "core.item.edit" : "core.item.new")}</SheetTitle>
          </SheetHeader>
          <div className="grid gap-4 px-4 pb-4 md:grid-cols-2">
            <TextField
              className="md:col-span-2"
              label={t("core.item.name")}
              value={f.name}
              onChange={(v) => set({ name: v })}
              required
              error={shown("name") ?? server.name}
              autoFocus
              example={t("core.example.shop_item")}
            />
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is the control */}
            <label className="flex min-h-10 items-center gap-2 md:col-span-2">
              <Checkbox checked={f.service} onCheckedChange={(v) => set({ service: v === true })} />
              {t("core.item.service")}
            </label>
            <div className="flex items-start gap-2">
              <TextField
                className="flex-1"
                label={t("core.item.price")}
                value={f.price}
                onChange={(v) => set({ price: v })}
                inputMode="decimal"
                entry="money"
                error={shown("price") ?? server.price_minor}
                example={t("core.example.amount")}
              />
              <div className="pt-6">
                <CurrencyPicker
                  accounts={accounts}
                  value={f.priceUnit}
                  onChange={(u) => set({ priceUnit: u })}
                  label={t("core.fx.currency")}
                />
              </div>
            </div>
            {item && seesCost && !counted ? (
              <TextField
                label={t("core.item.buy_price")}
                value={f.cost}
                onChange={(v) => set({ cost: v })}
                inputMode="decimal"
                entry="money"
                error={shown("cost") ?? server.buy_price_minor}
                example={t("core.example.amount")}
              />
            ) : null}
            {item && seesCost && counted ? (
              <p className="text-sm text-muted-foreground">{t("core.item.buy_price_locked")}</p>
            ) : null}
            {item || !seesCost ? null : (
              <div className="flex items-start gap-2">
                <TextField
                  className="flex-1"
                  label={t("core.item.buy_price")}
                  value={f.cost}
                  onChange={(v) => set({ cost: v })}
                  inputMode="decimal"
                  entry="money"
                  error={shown("cost") ?? server.cost_minor}
                  example={t("core.example.amount")}
                />
                <div className="pt-6">
                  <CurrencyPicker
                    accounts={accounts}
                    value={f.costUnit}
                    onChange={(u) => set({ costUnit: u })}
                    label={t("core.fx.currency")}
                  />
                </div>
              </div>
            )}
            <TextField
              label={t("core.item.unit")}
              value={f.unit}
              onChange={(v) => set({ unit: v })}
              suggestions={[...units.map((u) => u.name), ...ownUnits]}
              error={server.unit}
              example={t("core.example.shop_unit")}
            />
            {item || !counted || seesCost ? null : (
              <p className="text-small text-muted-foreground md:col-span-2" data-testid="item-cost-note">
                {t("core.access.staff.cost_by_manager")}
              </p>
            )}
            {item || !counted || !seesCost ? null : (
              <>
                <TextField
                  label={t("core.item.opening_qty")}
                  value={f.opening}
                  onChange={(v) => set({ opening: v })}
                  inputMode="decimal"
                  entry="number"
                  error={shown("opening") ?? server.opening_qty}
                  hint={t("core.item.opening_hint")}
                  example={t("core.example.qty")}
                />
                <WarehousePicker value={f.warehouse} onChange={(v) => set({ warehouse: v })} />
              </>
            )}
            <TextField
              label={t("core.item.barcode")}
              value={f.barcode}
              onChange={(v) => set({ barcode: v })}
              dir="ltr"
              error={server.barcode}
              example={t("core.example.barcode")}
            />
            <TextField
              label={t("core.item.category")}
              value={f.category}
              onChange={(v) => set({ category: v })}
              suggestions={categories}
              example={t("core.example.shop_category")}
            />
            <div className="md:col-span-2">
              <PhotoField
                url={shownPicture || null}
                alt={f.name || t("core.item.picture")}
                onChange={(photo) => {
                  if (!photo) setPicture("");
                  else
                    smallPicture(photo).then(setPicture, () =>
                      toast.add({ title: t("core.item.picture_bad"), type: "error" }),
                    );
                }}
                onError={() => toast.add({ title: t("core.item.picture_bad"), type: "error" })}
              />
            </div>
            <More label={t("core.item.pack_section")} open={packPart || packErrors}>
              <TextField
                label={names.wholesale}
                value={f.wholesale}
                onChange={(v) => set({ wholesale: v })}
                inputMode="decimal"
                entry="money"
                error={shown("wholesale")}
                example={t("core.example.amount")}
              />
              <TextField
                label={names.colleague}
                value={colleague}
                onChange={setColleague}
                inputMode="decimal"
                entry="money"
                error={shown("colleague")}
                example={t("core.example.amount")}
              />
              <TextField
                label={t("core.item.pack_label")}
                value={f.packLabel}
                onChange={(v) => set({ packLabel: v })}
                example={t("core.example.pack")}
              />
              <TextField
                label={t("core.item.pack_size")}
                value={f.packSize}
                onChange={(v) => set({ packSize: v })}
                inputMode="decimal"
                entry="number"
                error={shown("packSize") ?? server.pack_size}
                example={t("core.example.pack_size")}
              />
              <TextField
                label={t("core.item.pack_price")}
                value={f.packPrice}
                onChange={(v) => set({ packPrice: v })}
                inputMode="decimal"
                entry="money"
                error={shown("packPrice")}
                example={t("core.example.amount")}
              />
              <TextField
                label={t("core.item.pack_barcode")}
                value={f.packBarcode}
                onChange={(v) => set({ packBarcode: v })}
                dir="ltr"
                error={server.pack_barcode}
                example={t("core.example.barcode")}
              />
            </More>
            <More label={t("core.item.more_section")} open={moreErrors}>
              <TextField
                label={t("core.item.code")}
                value={f.code}
                onChange={(v) => set({ code: v })}
                dir="ltr"
                hint={item ? undefined : t("core.item.code_auto")}
                error={server.code}
                example={t("core.example.shop_code")}
              />
              {counted ? (
                <TextField
                  label={t("core.item.reorder_warn")}
                  value={f.reorder}
                  onChange={(v) => set({ reorder: v })}
                  inputMode="decimal"
                  entry="number"
                  error={shown("reorder")}
                  example={t("core.example.qty")}
                />
              ) : null}
              <TextField
                label={t("core.item.tax_rate")}
                value={f.tax}
                onChange={(v) => set({ tax: v })}
                inputMode="decimal"
                entry="number"
                hint={t("core.item.tax_hint")}
                error={shown("tax")}
                example={t("core.example.tax_rate")}
              />
              {f.service ? null : (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is the control
                <label className="flex min-h-10 items-center gap-2 md:col-span-2">
                  <Checkbox checked={f.tracked} onCheckedChange={(v) => set({ tracked: v === true })} />
                  {t("core.item.track")}
                </label>
              )}
              {server.tracked ? (
                <p role="alert" className="text-small text-destructive md:col-span-2">
                  {server.tracked}
                </p>
              ) : null}
              <div className="flex flex-col gap-1.5 md:col-span-2">
                <label htmlFor={notesId} className="text-small font-medium">
                  {t("core.item.note")}
                </label>
                <Textarea
                  id={notesId}
                  dir="auto"
                  value={f.description}
                  onChange={(e) => set({ description: e.target.value })}
                />
              </div>
              {item ? (
                // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is the control
                <label className="flex min-h-10 items-center gap-2 md:col-span-2">
                  <Checkbox checked={f.active} onCheckedChange={(v) => set({ active: v === true })} />
                  {t("core.item.active")}
                </label>
              ) : null}
            </More>
            {item ? (
              <div className="md:col-span-2">
                <AttachmentsPanel key={`att-${item.id}`} ownerKind="item" ownerId={item.id} />
              </div>
            ) : null}
          </div>
          <SheetFooter className="sticky bottom-0 mt-auto flex-row justify-end border-t bg-popover">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("core.common.cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending || update.isPending}>
              {t("core.common.save")}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
