import { decStr, intStr, type Item, type ItemUnit } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { useToast } from "@sarbast/ui-kit";
import { type SyntheticEvent, useState } from "react";
import { useCoreMutation, useErrorText, useFieldErrors } from "../lib";
import { useSeesCost } from "../screens/staff";
import { ITEM_UNITS } from "../shop";
import { amountError, FormDialog, TextField, toMinor } from "../ui";
import { Pair } from "./kit";

/** The unit is one free word; a known word keeps its unit code, any other stays as the shop wrote it. */
export function useUnitInput() {
  const t = useT();
  return (text: string, keep?: ItemUnit): { unit: ItemUnit; unit_label: string | null } => {
    const word = text.trim();
    const known = ITEM_UNITS.find((u) => t(`core.unit.${u}`) === word);
    return { unit: known ?? keep ?? "piece", unit_label: known || !word ? null : word };
  };
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

interface QuickItemProps {
  onOpenChange: (open: boolean) => void;
  onCreated: (item: Item) => void;
  name?: string;
}

/** A new product without leaving the form being filled. */
export function QuickItemDialog({ open, ...props }: QuickItemProps & { open: boolean }) {
  return open ? (
    // its events must not reach the form that opened it
    <div onSubmit={stop} onKeyDown={stop}>
      <QuickItemForm {...props} />
    </div>
  ) : null;
}

function QuickItemForm({ onOpenChange, onCreated, name: given = "" }: QuickItemProps) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const toUnit = useUnitInput();
  const create = useCoreMutation("core.item.create");
  const server = useFieldErrors(create.error);
  const seesCost = useSeesCost();
  const base = baseUnit();
  const [name, setName] = useState(given);
  const [unit, setUnit] = useState(() => t("core.unit.piece"));
  const [cost, setCost] = useState("");
  const [price, setPrice] = useState("");
  const [tried, setTried] = useState(false);
  const bad = (text: string) => {
    const key = text.trim() ? amountError(text, base, true) : null;
    return key ? t(key) : null;
  };
  const submit = () => {
    setTried(true);
    if (!name.trim() || !unit.trim() || bad(cost) || bad(price) || create.isPending) return;
    create.mutate(
      {
        name: name.trim(),
        code: "",
        category: "",
        ...toUnit(unit),
        price_minor: toMinor(price, base) ?? intStr("0"),
        cost_minor: toMinor(cost, base) ?? intStr("0"),
        reorder_level: decStr("0"),
        barcode: "",
        tracked: true,
        service: false,
      },
      {
        onSuccess: (item) => {
          toast.add({ title: t("core.classic.goods.created"), type: "success" });
          onCreated(item);
          onOpenChange(false);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  const currency = fmt.currency(base);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={t("core.classic.goods.quick_title")}
      submitLabel={t("core.classic.goods.quick_save")}
      pending={create.isPending}
      onSubmit={submit}
      testId="quick-item"
    >
      <TextField
        label={t("core.classic.goods.quick_name")}
        value={name}
        onChange={setName}
        required
        autoFocus
        noExample
        error={(tried && !name.trim() ? t("core.classic.goods.need_name") : null) ?? server.name}
      />
      <TextField
        label={t("core.classic.goods.unit")}
        value={unit}
        onChange={setUnit}
        required
        noExample
        error={tried && !unit.trim() ? t("core.classic.goods.need_unit") : null}
      />
      <Pair>
        {seesCost ? (
          <TextField
            label={t("core.classic.goods.cost_in", { currency })}
            value={cost}
            onChange={setCost}
            inputMode="decimal"
            entry="money"
            dir="ltr"
            noExample
            error={(tried ? bad(cost) : null) ?? server.cost_minor}
          />
        ) : null}
        <TextField
          label={t("core.classic.goods.price_in", { currency })}
          value={price}
          onChange={setPrice}
          inputMode="decimal"
          entry="money"
          dir="ltr"
          noExample
          error={(tried ? bad(price) : null) ?? server.price_minor}
        />
      </Pair>
      <p className="text-caption text-muted-foreground">{t("core.classic.goods.quick_hint")}</p>
    </FormDialog>
  );
}
