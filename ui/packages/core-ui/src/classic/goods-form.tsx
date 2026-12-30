import { type DecStr, decStr, intStr, type ItemCard, parseUserDecimal, toUserDecimal } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Textarea, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useDocCurrencies } from "../fx";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors } from "../lib";
import { useSeesCost } from "../screens/staff";
import { useWarehouses } from "../screens/warehouses";
import { useUnitName } from "../shop";
import { amountError, plainAmount, SelectField, TextField, toMinor } from "../ui";
import { AutoField, CheckField, FormPage, Pair, Missing } from "./kit";
import { useUnitInput } from "./quick-item";

export function ClassicItemNew() {
  return <ItemForm />;
}

export function ClassicItemEdit() {
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const found = useCoreQuery("core.item.get", { id });
  const item = found.data;
  return item ? <ItemForm key={item.id} item={item} /> : <Missing query={found} back="/items" />;
}

const typed = (m: { unit: string; minor: string }) => toUserDecimal(plainAmount(m));

/** A typed count: null when empty, false when it is not a number of zero or more. */
function quantity(text: string, whole: boolean): DecStr | null | false {
  if (!text.trim()) return null;
  const v = parseUserDecimal(text);
  if (v === null || v.startsWith("-") || (whole && v.includes("."))) return false;
  return decStr(v);
}

function ItemForm({ item }: { item?: ItemCard }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const unitName = useUnitName();
  const toUnit = useUnitInput();
  const notesId = useId();
  const create = useCoreMutation("core.item.create");
  const update = useCoreMutation("core.item.update");
  const server = useFieldErrors(create.error ?? update.error);
  const seesCost = useSeesCost();
  const base = baseUnit();
  const accounts = useCoreQuery("core.money.accounts", {}, seesCost).data ?? [];
  const currencies = useDocCurrencies(accounts);
  const settings = useCoreQuery("core.settings.get", {}).data;
  const next = useCoreQuery("core.shop.next_number", { kind: "item" }, !item).data;
  const warehouses = useWarehouses();

  const shownCost = item ? (item.buy?.price ?? item.cost) : null;
  const [name, setName] = useState(item?.name ?? "");
  const [unit, setUnit] = useState(() => (item ? unitName(item) : t("core.unit.piece")));
  const [currency, setCurrency] = useState(item?.price.unit ?? base);
  const [cost, setCost] = useState(shownCost && shownCost.minor !== "0" ? typed(shownCost) : "");
  const [price, setPrice] = useState(item && item.price.minor !== "0" ? typed(item.price) : "");
  // null: not touched yet, so it follows the shop's own rate and main warehouse
  const [tax, setTax] = useState<string | null>(item?.tax_rate ? toUserDecimal(item.tax_rate) : null);
  const [place, setPlace] = useState<string | null>(null);
  const [reorder, setReorder] = useState(
    item && Number(item.reorder_level) > 0 ? toUserDecimal(item.reorder_level) : "",
  );
  const [opening, setOpening] = useState("");
  const [tracked, setTracked] = useState(item?.tracked ?? true);
  const [active, setActive] = useState(item?.active ?? true);
  const [description, setDescription] = useState(item?.description ?? "");
  const [tried, setTried] = useState(false);

  const companyTax = settings?.profile.tax_rate_pct ?? "0";
  const taxOn = Number(companyTax) > 0 || settings?.sales?.tax_mode === "invoice" || Boolean(item?.tax_rate);
  const taxText = tax ?? (item ? "0" : toUserDecimal(companyTax));
  // the cost of counted goods is their average, which only purchases and stock entries move
  const costLocked = Boolean(item) && (item?.tracked !== false || currency !== base);
  const costUnit = costLocked && shownCost ? shownCost.unit : currency;

  const badMoney = (text: string) => {
    const key = text.trim() ? amountError(text, currency, true) : null;
    return key ? t(key) : null;
  };
  const badCount = (text: string, whole: boolean) =>
    quantity(text, whole) === false ? t("core.validation.number") : null;
  const errors = {
    name: name.trim() ? null : t("core.validation.required"),
    unit: unit.trim() ? null : t("core.validation.required"),
    cost: costLocked ? null : badMoney(cost),
    price: badMoney(price),
    tax: taxOn ? badCount(taxText, false) : null,
    reorder: badCount(reorder, !item),
    opening: item ? null : badCount(opening, true),
  };
  const shown = (k: keyof typeof errors) => (tried ? errors[k] : null);

  const submit = () => {
    setTried(true);
    if (create.isPending || update.isPending || Object.values(errors).some(Boolean)) return;
    const common = {
      name: name.trim(),
      ...toUnit(unit, item?.unit),
      price_minor: toMinor(price, currency) ?? intStr("0"),
      reorder_level: quantity(reorder, !item) || decStr("0"),
      description: description.trim() || null,
      tax_rate: taxOn ? quantity(taxText, false) || decStr("0") : (item?.tax_rate ?? null),
    };
    const done = (key: "core.classic.goods.created" | "core.classic.goods.saved") => () => {
      toast.add({ title: t(key), type: "success" });
      void navigate({ to: "/items" });
    };
    const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
    if (!item) {
      const opened = quantity(opening, true) || null;
      create.mutate(
        {
          ...common,
          code: "",
          category: "",
          barcode: "",
          service: false,
          tracked: true,
          cost_minor: toMinor(cost, currency) ?? intStr("0"),
          ...(currency !== base ? { price_unit: currency, cost_unit: currency } : {}),
          opening_qty: opened,
          warehouse_id: opened ? (place ?? warehouses.main?.id ?? null) : null,
        },
        { onSuccess: done("core.classic.goods.created"), onError },
      );
      return;
    }
    // the parts this page does not show stay as they are; extra prices cannot follow a new currency
    const same = currency === item.price.unit;
    const buy = !costLocked && seesCost && cost !== (shownCost ? typed(shownCost) : "") ? toMinor(cost, base) : null;
    update.mutate(
      {
        ...common,
        id: item.id,
        code: item.code,
        category: item.category,
        barcode: item.barcode,
        service: item.service ?? false,
        tracked: !item.service && tracked,
        active,
        cost_minor: item.cost.minor,
        ...(buy ? { buy_price_minor: buy } : {}),
        price_unit: currency === base ? "" : currency,
        wholesale_price_minor: same ? (item.wholesale_price?.minor ?? null) : null,
        colleague_price_minor: same ? (item.colleague_price?.minor ?? null) : null,
        pack_label: item.pack?.label ?? null,
        pack_size: item.pack?.size ?? null,
        pack_price_minor: same ? (item.pack?.price?.minor ?? null) : null,
        pack_barcode: item.pack?.barcode || null,
      },
      { onSuccess: done("core.classic.goods.saved"), onError },
    );
  };

  return (
    <FormPage
      title={t(item ? "core.classic.goods.edit" : "core.classic.goods.new")}
      submitLabel={t(item ? "core.classic.save_changes" : "core.classic.goods.create")}
      cancelTo="/items"
      pending={create.isPending || update.isPending}
      onSubmit={submit}
      testId="item-form"
    >
      <AutoField
        label={t("core.classic.goods.sku")}
        value={item ? item.code : next?.number}
        hint={t("core.classic.auto_hint")}
      />
      <TextField
        label={t("core.classic.name")}
        value={name}
        onChange={setName}
        required
        autoFocus
        noExample
        error={shown("name") ?? server.name}
      />
      <Pair>
        <TextField
          label={t("core.classic.goods.unit")}
          value={unit}
          onChange={setUnit}
          required
          noExample
          error={shown("unit") ?? server.unit}
        />
        <SelectField
          label={t("core.classic.goods.currency")}
          value={currency}
          onChange={setCurrency}
          required
          options={[...new Set([...currencies, currency])].map((u) => ({ value: u, label: fmt.currency(u) }))}
        />
      </Pair>
      <Pair>
        {seesCost ? (
          <TextField
            label={
              costUnit === currency
                ? t("core.classic.goods.cost")
                : t("core.classic.goods.cost_in", { currency: fmt.currency(costUnit) })
            }
            value={cost}
            onChange={setCost}
            disabled={costLocked}
            hint={costLocked ? t("core.item.buy_price_locked") : undefined}
            inputMode="decimal"
            entry="money"
            dir="ltr"
            noExample
            error={shown("cost") ?? server.cost_minor ?? server.buy_price_minor}
          />
        ) : null}
        <TextField
          label={t("core.classic.goods.price")}
          value={price}
          onChange={setPrice}
          inputMode="decimal"
          entry="money"
          dir="ltr"
          noExample
          error={shown("price") ?? server.price_minor}
        />
      </Pair>
      <Pair>
        {taxOn ? (
          <TextField
            label={t("core.classic.goods.tax_rate")}
            value={taxText}
            onChange={setTax}
            inputMode="decimal"
            entry="number"
            dir="ltr"
            noExample
            error={shown("tax") ?? server.tax_rate}
          />
        ) : null}
        <TextField
          label={t("core.classic.goods.reorder")}
          value={reorder}
          onChange={setReorder}
          inputMode="decimal"
          entry="number"
          dir="ltr"
          noExample
          error={shown("reorder") ?? server.reorder_level}
        />
      </Pair>
      {item ? (
        <>
          <CheckField
            label={t("core.classic.goods.tracked")}
            checked={tracked}
            onChange={setTracked}
            disabled={item.service}
          />
          <CheckField label={t("core.classic.active")} checked={active} onChange={setActive} />
        </>
      ) : seesCost ? (
        <Pair>
          <TextField
            label={t("core.classic.goods.opening")}
            value={opening}
            onChange={setOpening}
            inputMode="numeric"
            entry="number"
            dir="ltr"
            noExample
            error={shown("opening") ?? server.opening_qty}
          />
          <SelectField
            label={t("core.classic.goods.opening_warehouse")}
            value={place ?? warehouses.main?.id ?? ""}
            onChange={setPlace}
            options={warehouses.active.map((w) => ({ value: w.id, label: w.name }))}
          />
        </Pair>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={notesId} className="text-small font-medium">
          {t("core.classic.goods.description")}
        </label>
        <Textarea id={notesId} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
    </FormPage>
  );
}
