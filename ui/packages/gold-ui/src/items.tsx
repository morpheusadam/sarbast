import type { GoldItem, ItemForm, ItemMetal, ItemWageMode } from "@sarbast/client-gold";
import { baseUnit, currencyScale, useFormat, useT } from "@sarbast/i18n";
import { type DecStr, toUserDecimal } from "@sarbast/client-core";
import { Button, type DataColumn, DataTable, PhotoField, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Link2, Pencil, Plus, Power, Wand2 } from "lucide-react";
import { useState } from "react";
import { toGrams, toMinor, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery } from "./lib";
import { FormDialog, LookupField, Screen, TextField, useNewKey } from "./ui";
import { PickField } from "./pick-field";

const FORMS: readonly ItemForm[] = ["tagged", "untagged", "coin", "ingot"];
const METALS: readonly ItemMetal[] = ["gold", "platinum", "silver"];
const WAGES: readonly ItemWageMode[] = ["per_gram", "fixed", "percent"];

/** Minor units back to the text a user would type. */
function typed(minor: string): string {
  const scale = currencyScale(baseUnit());
  if (!scale) return minor;
  const padded = minor.padStart(scale + 1, "0");
  return toUserDecimal(`${padded.slice(0, -scale)}.${padded.slice(-scale)}`);
}

function ItemDialog({ item, onClose }: { item: GoldItem | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.item.save");
  const [code, setCode] = useState(item?.code ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [note, setNote] = useState(item?.note ?? "");
  const [form, setForm] = useState<ItemForm>(item?.form ?? "tagged");
  const [metal, setMetal] = useState<ItemMetal>(item?.metal ?? "gold");
  const [group, setGroup] = useState(item?.group ?? "");
  const [karat, setKarat] = useState(item?.karat ? String(item.karat) : "");
  const [weight, setWeight] = useState(item && item.weight !== "0.000" ? toUserDecimal(item.weight) : "");
  const [unit, setUnit] = useState<"gram" | "piece">(item?.unit ?? "piece");
  const [wageMode, setWageMode] = useState<ItemWageMode>(item?.wage_mode ?? "per_gram");
  const [wage, setWage] = useState(item && item.wage.minor !== "0" ? typed(item.wage.minor) : "");
  const [wagePct, setWagePct] = useState(item && item.wage_percent !== "0.000" ? toUserDecimal(item.wage_percent) : "");
  const [stoneKind, setStoneKind] = useState(item?.stone_kind ?? "");
  const [stoneWeight, setStoneWeight] = useState(
    item && item.stone_weight !== "0.000" ? toUserDecimal(item.stone_weight) : "",
  );
  const [stonePrice, setStonePrice] = useState(item && item.stone.minor !== "0" ? typed(item.stone.minor) : "");
  const [maker, setMaker] = useState(item?.maker ?? "");
  const [colour, setColour] = useState(item?.colour ?? "");
  const [size, setSize] = useState(item?.size ?? "");
  const [taxCode, setTaxCode] = useState(item?.tax_code ?? "");
  const [barcode, setBarcode] = useState(item?.barcode ?? "");
  const [tried, setTried] = useState(false);

  const karatNum = karat.trim() ? Number(karat) : undefined;
  const karatBad = karatNum !== undefined && (!Number.isInteger(karatNum) || karatNum < 1 || karatNum > 24);
  const grams = weight.trim() ? toGrams(weight) : null;
  const weightBad = weight.trim() !== "" && !grams;
  const needsWeight = form === "coin" || form === "ingot";
  const wageMinor = wage.trim() ? toMinor(wage) : toMinor("0");
  const stoneMinor = stonePrice.trim() ? toMinor(stonePrice) : toMinor("0");
  const stoneGrams = stoneWeight.trim() ? toGrams(stoneWeight) : null;
  const pct = wagePct.trim() ? toGrams(wagePct) : null;

  const submit = () => {
    setTried(true);
    if (!code.trim() || !name.trim() || karatBad || weightBad || !wageMinor || !stoneMinor) return;
    if (needsWeight && (!grams || karatNum === undefined)) return;
    save.mutate(
      {
        id: item?.id,
        code: code.trim(),
        name: name.trim(),
        note: note.trim(),
        form,
        metal,
        group: group.trim(),
        karat: karatNum,
        weight: (grams ?? undefined) as DecStr | undefined,
        unit,
        wage_mode: wageMode,
        wage_minor: wageMinor,
        wage_percent: (pct ?? undefined) as DecStr | undefined,
        stone_kind: stoneKind.trim(),
        stone_weight: (stoneGrams ?? undefined) as DecStr | undefined,
        stone_minor: stoneMinor,
        maker: maker.trim(),
        colour: colour.trim(),
        size: size.trim(),
        tax_code: taxCode.trim(),
        barcode: barcode.trim(),
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.item.saved"), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const required = t("gold.validation.required");
  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t(item ? "gold.item.edit" : "gold.item.add")}
      description={form === "coin" || form === "ingot" ? t("gold.item.coin_note") : undefined}
      submitLabel={t("gold.common.save")}
      pending={save.isPending}
      onSubmit={submit}
      testId="item-dialog"
    >
      <TextField
        label={t("gold.item.code")}
        value={code}
        onChange={setCode}
        dir="ltr"
        error={tried && !code.trim() ? required : null}
        required
        autoFocus={!item}
        testId="item-code"
        example={t("gold.example.code")}
      />
      <TextField
        label={t("gold.item.name")}
        value={name}
        onChange={setName}
        error={tried && !name.trim() ? required : null}
        required
        autoFocus={!!item}
        testId="item-name"
        example={t("gold.example.name")}
      />
      <LookupField
        label={t("gold.item.form")}
        value={form}
        onChange={(v) => setForm(v as ItemForm)}
        options={FORMS.map((f) => ({ value: f, label: t(`gold.item.form_${f}`) }))}
        testId="item-form"
      />
      <LookupField
        label={t("gold.item.metal")}
        value={metal}
        onChange={(v) => setMetal(v as ItemMetal)}
        options={METALS.map((m) => ({ value: m, label: t(`gold.item.metal_${m}`) }))}
      />
      <TextField
        example={t("gold.example.group")}
        label={t("gold.item.group")}
        value={group}
        onChange={setGroup}
        testId="item-group"
      />
      <TextField
        label={t("gold.tags.karat")}
        value={karat}
        onChange={setKarat}
        dir="ltr"
        inputMode="decimal"
        error={tried && (karatBad || (needsWeight && karatNum === undefined)) ? required : null}
        testId="item-karat"
        entry="ayar"
        example={t("gold.example.ayar")}
      />
      <TextField
        label={t("gold.tags.weight")}
        weigh
        value={weight}
        onChange={setWeight}
        dir="ltr"
        inputMode="decimal"
        error={tried && (weightBad || (needsWeight && !grams)) ? required : null}
        testId="item-weight"
        entry="weight"
        example={t("gold.example.weight")}
      />
      <LookupField
        label={t("gold.item.unit")}
        value={unit}
        onChange={(v) => setUnit(v as "gram" | "piece")}
        options={[
          { value: "piece", label: t("gold.item.unit_piece") },
          { value: "gram", label: t("gold.item.unit_gram") },
        ]}
      />
      <LookupField
        label={t("gold.tags.wage_mode")}
        value={wageMode}
        onChange={(v) => setWageMode(v as ItemWageMode)}
        options={WAGES.map((w) => ({
          value: w,
          label: t(
            w === "per_gram"
              ? "gold.tags.wage_per_gram"
              : w === "fixed"
                ? "gold.tags.wage_fixed"
                : "gold.tags.wage_percent",
          ),
        }))}
        testId="item-wage-mode"
      />
      {wageMode === "percent" ? (
        <TextField
          label={t("gold.tags.wage_percent")}
          value={wagePct}
          onChange={setWagePct}
          dir="ltr"
          inputMode="decimal"
          entry="percent"
          example={t("gold.example.percent")}
        />
      ) : (
        <TextField
          label={t("gold.tags.wage")}
          value={wage}
          onChange={setWage}
          dir="ltr"
          inputMode="decimal"
          error={tried && !wageMinor ? t("gold.validation.positive") : null}
          testId="item-wage"
          entry="money"
          example={t("gold.example.amount")}
        />
      )}
      <TextField
        example={t("gold.example.stone_kind")}
        label={t("gold.item.stone_kind")}
        value={stoneKind}
        onChange={setStoneKind}
      />
      <TextField
        label={t("gold.item.stone_weight")}
        value={stoneWeight}
        onChange={setStoneWeight}
        dir="ltr"
        inputMode="decimal"
        entry="weight"
        example={t("gold.example.weight")}
      />
      <TextField
        label={t("gold.item.stone_price")}
        value={stonePrice}
        onChange={setStonePrice}
        dir="ltr"
        inputMode="decimal"
        entry="money"
        example={t("gold.example.amount")}
      />
      <TextField label={t("gold.item.maker")} value={maker} onChange={setMaker} example={t("gold.example.name")} />
      <TextField example={t("gold.example.colour")} label={t("gold.item.colour")} value={colour} onChange={setColour} />
      <TextField example={t("gold.example.size")} label={t("gold.item.size")} value={size} onChange={setSize} />
      <TextField
        label={t("gold.item.tax_code")}
        value={taxCode}
        onChange={setTaxCode}
        dir="ltr"
        example={t("gold.example.code")}
      />
      <TextField
        label={t("gold.item.barcode")}
        value={barcode}
        onChange={setBarcode}
        dir="ltr"
        testId="item-barcode"
        example={t("gold.example.code")}
      />
      <TextField label={t("gold.item.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
      {item ? <ItemPhoto item={item} /> : null}
    </FormDialog>
  );
}

/** The picture of the item; saved (or removed) as soon as it is picked, apart from the rest of the form. */
function ItemPhoto({ item }: { item: GoldItem }) {
  const toast = useToast();
  const errorText = useGoldErrorText();
  const [has, setHas] = useState(item.has_photo);
  const photo = useGoldQuery("gold.item.photo", { id: item.id });
  const save = useGoldMutation("gold.item.set_photo");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <PhotoField
      url={has ? photo.data?.data_url : null}
      alt={item.name}
      busy={save.isPending}
      onError={fail}
      onChange={(next) =>
        save.mutate({ id: item.id, photo: next }, { onSuccess: (r) => setHas(r.has_photo), onError: fail })
      }
    />
  );
}

/** Points label-only tags (no descriptive card yet) at an item. */
function LinkDialog({ item, onClose }: { item: GoldItem; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const tags = useGoldQuery("gold.tag.list", {});
  const link = useGoldMutation("gold.item.link_tags");
  const [tagId, setTagId] = useState("");
  const open = (tags.data ?? []).filter((x) => x.status === "label_only" && x.item_code !== item.code);
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.item.link_title", { item: item.name })}
      submitLabel={t("gold.item.link")}
      pending={link.isPending}
      onSubmit={() => {
        if (!tagId) return;
        link.mutate(
          { item_code: item.code, tag_ids: [tagId] },
          {
            onSuccess: () => {
              toast.add({ title: t("gold.item.linked"), type: "success" });
              onClose();
            },
            onError: (e) => toast.add({ title: errorText(e), type: "error" }),
          },
        );
      }}
      testId="item-link-dialog"
    >
      {open.length === 0 ? (
        <p className="text-muted-foreground">{t("gold.item.link_none")}</p>
      ) : (
        <PickField
          example={t("gold.example.item")}
          label={t("gold.item.link_pick")}
          value={tagId}
          onChange={setTagId}
          options={open.map((x) => ({ value: x.id, label: `${x.tag} ${x.name}` }))}
          testId="item-link-tag"
          none
          autoFocus
        />
      )}
    </FormDialog>
  );
}

/** The gold item master (SB-59): one list for untagged, tagged, coin and ingot goods. */
export function GoldItemsScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.item.list", {});
  const setActive = useGoldMutation("gold.item.set_active");
  const migrate = useGoldMutation("gold.item.migrate");
  const [editing, setEditing] = useState<GoldItem | "new" | null>(null);
  const [linking, setLinking] = useState<GoldItem | null>(null);
  useNewKey(() => setEditing("new"), editing === null && linking === null);

  const unlinked = list.data?.unlinked ?? { tags: 0, coins: 0 };
  const columns: DataColumn<GoldItem>[] = [
    { id: "code", header: t("gold.item.code"), cell: (i) => <span dir="ltr">{i.code}</span>, sortValue: (i) => i.code },
    {
      id: "name",
      header: t("gold.item.name"),
      cell: (i) => (
        <span className="font-medium">
          {i.name}
          {i.active ? null : <span className="text-muted-foreground"> ({t("gold.item.inactive")})</span>}
        </span>
      ),
      sortValue: (i) => i.name,
    },
    { id: "form", header: t("gold.item.form"), cell: (i) => t(`gold.item.form_${i.form}`), sortValue: (i) => i.form },
    {
      id: "karat",
      header: t("gold.tags.karat"),
      cell: (i) => (i.karat ? <span className="tabular-nums">{fmt.number(String(i.karat))}</span> : ""),
      sortValue: (i) => i.karat ?? 0,
      align: "end",
    },
    {
      id: "weight",
      header: t("gold.tags.weight"),
      cell: (i) => (i.weight === "0.000" ? "" : <span className="tabular-nums">{g.grams(i.weight)}</span>),
      sortValue: (i) => Number(i.weight),
      align: "end",
    },
    {
      id: "wage",
      header: t("gold.tags.wage"),
      cell: (i) => (
        <span className="tabular-nums">
          {i.wage_mode === "percent" ? `${fmt.number(i.wage_percent)}%` : g.amount(i.wage)}
        </span>
      ),
      sortValue: (i) => Number(i.wage.minor),
      align: "end",
    },
    {
      id: "stock",
      header: t("gold.item.on_hand"),
      cell: (i) => <span className="tabular-nums">{fmt.number(String(i.on_hand))}</span>,
      sortValue: (i) => i.on_hand,
      align: "end",
    },
    {
      id: "status",
      header: t("gold.item.active"),
      cell: (i) => (
        <StatusChip tone={i.active ? "posted" : "neutral"}>
          {t(i.active ? "gold.item.active" : "gold.item.inactive")}
        </StatusChip>
      ),
      sortValue: (i) => (i.active ? 1 : 0),
    },
    {
      id: "actions",
      header: "",
      cell: (i) => (
        <span className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("gold.item.edit")}
            onClick={() => setEditing(i)}
            data-testid={`item-edit-${i.code}`}
          >
            <Pencil aria-hidden />
          </Button>
          {i.form === "tagged" ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("gold.item.link")}
              onClick={() => setLinking(i)}
              data-testid={`item-link-${i.code}`}
            >
              <Link2 aria-hidden />
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            aria-label={t(i.active ? "gold.item.switch_off" : "gold.item.switch_on")}
            data-testid={`item-active-${i.code}`}
            onClick={() =>
              setActive.mutate(
                { id: i.id, active: !i.active },
                { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
              )
            }
          >
            <Power aria-hidden />
          </Button>
        </span>
      ),
    },
  ];

  return (
    <Screen
      title={t("gold.item.title")}
      description={t("gold.item.description")}
      testId="gold-items"
      actions={
        <Button variant="outline" onClick={() => setEditing("new")} data-testid="item-add">
          <Plus aria-hidden />
          {t("gold.item.add")}
        </Button>
      }
    >
      {unlinked.tags + unlinked.coins > 0 ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3"
          data-testid="item-migrate-banner"
        >
          <span>
            {t("gold.item.migrate_hint", {
              tags: fmt.number(String(unlinked.tags)),
              coins: fmt.number(String(unlinked.coins)),
            })}
          </span>
          <Button
            variant="outline"
            disabled={migrate.isPending}
            data-testid="item-migrate"
            onClick={() =>
              migrate.mutate(
                {},
                {
                  onSuccess: (r) =>
                    toast.add({
                      title: t("gold.item.migrated", {
                        items: fmt.number(String(r.items)),
                        tags: fmt.number(String(r.tags)),
                        coins: fmt.number(String(r.coins)),
                      }),
                      type: "success",
                    }),
                  onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                },
              )
            }
          >
            <Wand2 aria-hidden />
            {t("gold.item.migrate")}
          </Button>
        </div>
      ) : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-items-1"
          testId="item-table"
          caption={t("gold.item.title")}
          columns={columns}
          rows={list.data?.items ?? []}
          rowId={(i) => i.id}
          searchText={(i) => `${i.code} ${i.name} ${i.group} ${i.barcode}`}
          emptyText={t("gold.item.empty")}
        />
      </QueryState>
      {editing ? <ItemDialog item={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      {linking ? <LinkDialog item={linking} onClose={() => setLinking(null)} /> : null}
    </Screen>
  );
}
