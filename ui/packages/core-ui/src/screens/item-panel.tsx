import { AttachmentsPanel } from "../attachments/attachments-panel";
import { decStr, intStr, type Item, type ItemUnit, parseUserDecimal, toUserDecimal } from "@sarbast/client-core";
import { baseUnit, dirOf, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  matchKey,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  useToast,
} from "@sarbast/ui-kit";
import { type ComponentProps, type FormEvent, type KeyboardEvent, useState } from "react";
import { CurrencyPicker } from "../fx";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors } from "../lib";
import { ITEM_UNITS, useShop, useExample } from "../shop";
import { amountError, plainAmount, SelectField, TextField, toMinor } from "../ui";
import { ShopItemPanel } from "./shop-item-panel";

/** New or edited item side panel, opened from the item screens and from the invoice item lookup. */
export function ItemPanel(props: ComponentProps<typeof PlainItemPanel>) {
  return useShop() ? <ShopItemPanel {...props} /> : <PlainItemPanel {...props} />;
}

function PlainItemPanel({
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
  const example = useExample();
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useCoreMutation("core.item.create");
  const update = useCoreMutation("core.item.update");
  const server = useFieldErrors(create.error ?? update.error);
  const itemList = useCoreQuery("core.item.list", {});
  const categories = [...new Set((itemList.data ?? []).map((i) => i.category).filter((c): c is string => !!c))];
  const accounts = useCoreQuery("core.money.accounts", {});
  const [f, setF] = useState({
    priceUnit: item?.price.unit ?? baseUnit(),
    costUnit: baseUnit(),
    name: item?.name ?? initialName,
    code: item?.code ?? "",
    category: item?.category ?? "",
    unit: item?.unit ?? ("piece" as ItemUnit),
    price: item ? toUserDecimal(plainAmount(item.price)) : "",
    cost: "",
    reorder: toUserDecimal(item?.reorder_level ?? "0"),
    barcode: item?.barcode ?? initialBarcode,
    active: item?.active ?? true,
  });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const priceKey = amountError(f.price, f.priceUnit, true);
  const costKey = f.cost.trim() ? amountError(f.cost, f.costUnit, true) : null;
  const reorderOk = parseUserDecimal(f.reorder || "0") !== null;
  const errors = {
    name: (tried && !f.name.trim() ? t("core.error.item.name_required") : null) ?? server.name ?? null,
    code: (tried && !f.code.trim() ? t("core.validation.required") : null) ?? server.code ?? null,
    price: tried && priceKey ? t(priceKey) : null,
    cost: tried && costKey ? t(costKey) : null,
    reorder: tried && !reorderOk ? t("core.validation.number") : null,
  };

  const save = () => {
    setTried(true);
    if (create.isPending || update.isPending) return;
    if (!f.name.trim() || !f.code.trim() || priceKey || costKey || !reorderOk) return;
    const input = {
      name: f.name.trim(),
      code: f.code.trim(),
      category: f.category,
      unit: f.unit,
      price_minor: toMinor(f.price, f.priceUnit) ?? intStr("0"),
      cost_minor: toMinor(f.cost || "0", f.costUnit) ?? intStr("0"),
      reorder_level: decStr(parseUserDecimal(f.reorder || "0") ?? "0"),
      barcode: f.barcode,
      // only a non-base currency is sent: no unit means the base currency
      ...(item || f.priceUnit !== baseUnit() ? { price_unit: f.priceUnit !== baseUnit() ? f.priceUnit : "" } : {}),
      ...(!item && f.costUnit !== baseUnit() ? { cost_unit: f.costUnit } : {}),
    };
    const done = (key: "core.item.created_toast" | "core.item.saved_toast") => (saved: Item) => {
      toast.add({ title: t(key, { name: saved.name }), type: "success" });
      onCreated?.(saved);
      onClose();
    };
    const onError = (e: Parameters<typeof errorText>[0]) => toast.add({ title: errorText(e), type: "error" });
    if (item) {
      update.mutate({ ...input, id: item.id, active: f.active }, { onSuccess: done("core.item.saved_toast"), onError });
    } else {
      create.mutate(input, { onSuccess: done("core.item.created_toast"), onError });
    }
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

  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent
        dir={dirOf(locale)}
        side={dirOf(locale) === "rtl" ? "left" : "right"}
        closeLabel={t("kit.close")}
        className="gap-0 overflow-y-auto data-[side=left]:w-full data-[side=left]:sm:max-w-md data-[side=right]:w-full data-[side=right]:sm:max-w-md"
        data-testid="item-dialog"
      >
        <form onSubmit={submit} onKeyDown={onKeyDown} className="flex min-h-full flex-col" noValidate>
          <SheetHeader>
            <SheetTitle>{t(item ? "core.item.edit" : "core.item.new")}</SheetTitle>
          </SheetHeader>
          <div className="grid gap-4 px-4 sm:grid-cols-2">
            <TextField
              className="sm:col-span-2"
              label={t("core.item.name")}
              value={f.name}
              onChange={(v) => set({ name: v })}
              required
              error={errors.name}
              autoFocus
              example={example("item_name")}
            />
            <TextField
              label={t("core.item.code")}
              value={f.code}
              onChange={(v) => set({ code: v })}
              required
              dir="ltr"
              error={errors.code}
              example={t("core.example.item_code")}
            />
            <TextField
              label={t("core.item.barcode")}
              value={f.barcode}
              onChange={(v) => set({ barcode: v })}
              dir="ltr"
              inputMode="numeric"
              example={t("core.example.barcode")}
            />
            <TextField
              label={t("core.item.category")}
              value={f.category}
              onChange={(v) => set({ category: v })}
              suggestions={categories}
              example={t("core.example.item_category")}
            />
            <SelectField
              label={t("core.item.unit")}
              value={f.unit}
              onChange={(v) => set({ unit: v as ItemUnit })}
              options={ITEM_UNITS.map((u) => ({ value: u, label: t(`core.unit.${u}`) }))}
            />
            <TextField
              label={t("core.item.price")}
              value={f.price}
              onChange={(v) => set({ price: v })}
              inputMode="decimal"
              entry="money"
              dir="ltr"
              required
              error={errors.price}
              example={t("core.example.amount")}
            />
            <CurrencyPicker
              accounts={accounts.data ?? []}
              value={f.priceUnit}
              onChange={(u) => set({ priceUnit: u })}
              label={t("core.fx.currency")}
            />
            {item ? null : (
              <CurrencyPicker
                accounts={accounts.data ?? []}
                value={f.costUnit}
                onChange={(u) => set({ costUnit: u })}
                label={t("core.fx.currency")}
              />
            )}
            {item ? null : (
              <TextField
                label={t("core.item.cost")}
                value={f.cost}
                onChange={(v) => set({ cost: v })}
                inputMode="decimal"
                entry="money"
                dir="ltr"
                error={errors.cost}
                example={t("core.example.amount")}
              />
            )}
            <TextField
              label={t("core.item.reorder_level")}
              value={f.reorder}
              onChange={(v) => set({ reorder: v })}
              inputMode="decimal"
              entry="number"
              dir="ltr"
              error={errors.reorder}
              example={t("core.example.qty")}
            />
            {item ? (
              // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is the control
              <label className="flex min-h-10 items-center gap-2 sm:col-span-2">
                <Checkbox checked={f.active} onCheckedChange={(v) => set({ active: v === true })} />
                {t("core.item.active")}
              </label>
            ) : null}
            {item ? (
              <div className="sm:col-span-2">
                <AttachmentsPanel key={`att-${item.id}`} ownerKind="item" ownerId={item.id} />
              </div>
            ) : null}
          </div>
          <SheetFooter className="flex-row justify-end">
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
