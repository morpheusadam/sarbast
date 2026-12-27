import { toUserDecimal } from "@sarbast/client-core";
import type { Karat, PriceItem, Worksheet } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, Checkbox, cn, type DataColumn, DataTable, QueryState, useToast } from "@sarbast/ui-kit";
import { Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import { KARATS, toGrams, toMinor, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery } from "./lib";
import { FormDialog, LookupField, Panel, Screen, TextField, useNewKey } from "./ui";

type Group = PriceItem["group"];
type Mode = Worksheet["inputs"]["making_mode"];
const GROUPS: readonly Group[] = ["stone", "pearl"];
const UNITS: readonly PriceItem["unit"][] = ["carat", "piece"];
const MODES: readonly Mode[] = ["fixed", "per_gram"];
const ROWS = ["gold_minor", "stones_minor", "pearls_minor", "plating_minor", "other_minor"] as const;
const TAIL = ["making_minor", "profit_minor", "gold_profit_minor", "rounding_minor", "total_minor"] as const;

/** Add or change one stone or pearl price. */
function PriceDialog({ item, onClose }: { item: PriceItem | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.price.save");
  const [group, setGroup] = useState<Group>(item?.group ?? "stone");
  const [name, setName] = useState(item?.name ?? "");
  const [size, setSize] = useState(item?.size ?? "");
  const [unit, setUnit] = useState<PriceItem["unit"]>(item?.unit ?? "carat");
  const [buy, setBuy] = useState(item?.buy.minor ?? "");
  const [sell, setSell] = useState(item?.sell.minor ?? "");
  const [hidden, setHidden] = useState(item?.hidden ? "yes" : "no");
  const [tried, setTried] = useState(false);
  const buyMinor = toMinor(buy.trim() || "0");
  const sellMinor = toMinor(sell.trim() || "0");

  const submit = () => {
    setTried(true);
    if (!name.trim() || buyMinor === null || sellMinor === null) return;
    save.mutate(
      {
        id: item?.id,
        group,
        name: name.trim(),
        size: size.trim() || undefined,
        unit,
        buy_minor: buyMinor,
        sell_minor: sellMinor,
        hidden: hidden === "yes",
      },
      { onSuccess: onClose, onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(item ? "gold.sheet.price_edit" : "gold.sheet.price_add")}
      submitLabel={t("gold.common.save")}
      pending={save.isPending}
      onSubmit={submit}
      testId="price-dialog"
    >
      <LookupField
        example={t("gold.example.group")}
        label={t("gold.sheet.group")}
        value={group}
        onChange={(v) => setGroup(v as Group)}
        options={GROUPS.map((v) => ({ value: v, label: t(`gold.sheet.group.${v}`) }))}
        testId="price-group"
      />
      <TextField
        label={t("gold.sheet.item_name")}
        value={name}
        onChange={setName}
        error={tried && !name.trim() ? t("gold.validation.required") : null}
        required
        autoFocus
        testId="price-name"
        example={t("gold.example.name")}
      />
      <TextField
        example={t("gold.example.code")}
        label={t("gold.sheet.size")}
        value={size}
        onChange={setSize}
        testId="price-size"
      />
      <LookupField
        example={t("gold.example.unit")}
        label={t("gold.sheet.unit")}
        value={unit}
        onChange={(v) => setUnit(v as PriceItem["unit"])}
        options={UNITS.map((v) => ({ value: v, label: t(`gold.sheet.unit.${v}`) }))}
        testId="price-unit"
      />
      <TextField
        label={t("gold.sheet.buy")}
        value={buy}
        onChange={setBuy}
        dir="ltr"
        inputMode="decimal"
        error={tried && buyMinor === null ? t("gold.validation.number") : null}
        testId="price-buy"
        entry="money"
        example={t("gold.example.amount")}
      />
      <TextField
        label={t("gold.sheet.sell")}
        value={sell}
        onChange={setSell}
        dir="ltr"
        inputMode="decimal"
        error={tried && sellMinor === null ? t("gold.validation.number") : null}
        testId="price-sell"
        entry="money"
        example={t("gold.example.amount")}
      />
      <LookupField
        example={t("gold.example.yes_no")}
        label={t("gold.sheet.hidden")}
        value={hidden}
        onChange={setHidden}
        options={[
          { value: "no", label: t("gold.sheet.no") },
          { value: "yes", label: t("gold.sheet.yes") },
        ]}
        testId="price-hidden"
      />
    </FormDialog>
  );
}

interface Line {
  key: number;
  item: string;
  qty: string;
  count: string;
}

const emptyLine = (key: number): Line => ({ key, item: "", qty: "1", count: "1" });

/** A left-to-right decimal field. */
function NumberField(props: {
  label: string;
  weigh?: boolean;
  value: string;
  onChange: (value: string) => void;
  testId: string;
  example?: string;
  error?: string | null;
  entry?: "money" | "number" | "weight" | "percent";
}) {
  const { entry, weigh, ...rest } = props;
  const kind = entry ?? (weigh ? "weight" : "number");
  return <TextField {...rest} weigh={weigh} dir="ltr" inputMode="decimal" entry={kind} />;
}

/** One pricing sheet: the parts of a piece; the server computes the price with today's rate. */
function SheetDialog({
  sheet,
  items,
  onClose,
}: {
  sheet: Worksheet | null;
  items: readonly PriceItem[];
  onClose: () => void;
}) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const platings = useGoldQuery("gold.plating.list", {});
  const save = useGoldMutation("gold.worksheet.save");
  const old = sheet?.inputs;
  const [code, setCode] = useState(sheet?.code ?? "");
  const [name, setName] = useState(sheet?.name ?? "");
  const [karat, setKarat] = useState<Karat>(sheet?.karat ?? 18);
  const [weight, setWeight] = useState(toUserDecimal(sheet?.weight ?? ""));
  const [lines, setLines] = useState<Line[]>(
    old?.lines.length
      ? old.lines.map((l, i) => ({ key: i, item: l.item_id, qty: toUserDecimal(l.qty), count: String(l.count) }))
      : [emptyLine(0)],
  );
  const [plating, setPlating] = useState(old?.plating_id ?? "");
  const [platingQty, setPlatingQty] = useState(toUserDecimal(old?.plating_qty ?? "1"));
  const [other, setOther] = useState(old?.other_minor ?? "");
  const [mode, setMode] = useState<Mode>(old?.making_mode ?? "fixed");
  const [making, setMaking] = useState(old?.making_minor ?? "");
  // A new sheet starts from the made-goods default profit % (gold settings) until the user types one.
  const defaultProfit = useGoldQuery("gold.settings.get", {}).data?.made_goods.default_profit_pct;
  const [typedProfit, setProfit] = useState<string | null>(old ? toUserDecimal(old.profit_pct ?? "") : null);
  const profit = typedProfit ?? (defaultProfit && defaultProfit !== "0" ? toUserDecimal(defaultProfit) : "");
  const [goldProfit, setGoldProfit] = useState(toUserDecimal(old?.gold_profit_pct ?? ""));
  const [rounding, setRounding] = useState(old?.rounding_minor ?? "1000");
  const [tried, setTried] = useState(false);

  const grams = toGrams(weight.trim() || "0");
  const used = lines.filter((l) => l.item);
  const parts = used.map((l) => ({ item_id: l.item, qty: toGrams(l.qty), count: Number(l.count) }));
  const badLine = parts.some((p) => p.qty === null || !Number.isInteger(p.count) || p.count < 0);
  const otherMinor = toMinor(other.trim() || "0");
  const makingMinor = toMinor(making.trim() || "0");
  const roundingMinor = toMinor(rounding.trim() || "0");
  const plateQty = toGrams(platingQty);
  const missing = t("gold.validation.required");

  const setLine = (key: number, patch: Partial<Line>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const submit = () => {
    setTried(true);
    if (!code.trim() || !name.trim() || grams === null || badLine) return;
    if (otherMinor === null || makingMinor === null || roundingMinor === null) return;
    if (plating && plateQty === null) return;
    save.mutate(
      {
        id: sheet?.id,
        code: code.trim(),
        name: name.trim(),
        karat,
        weight: grams,
        lines: parts.map((p) => ({ item_id: p.item_id, qty: p.qty!, count: p.count })),
        plating_id: plating || undefined,
        plating_qty: plating ? (plateQty ?? undefined) : undefined,
        other_minor: otherMinor,
        making_mode: mode,
        making_minor: makingMinor,
        profit_pct: profit.trim() || undefined,
        gold_profit_pct: goldProfit.trim() || undefined,
        rounding_minor: roundingMinor,
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.sheet.saved"), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={t(sheet ? "gold.sheet.edit" : "gold.sheet.add")}
      description={t("gold.sheet.hint")}
      submitLabel={t("gold.common.save")}
      pending={save.isPending}
      onSubmit={submit}
      testId="sheet-dialog"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("gold.sheet.code")}
          value={code}
          onChange={setCode}
          error={tried && !code.trim() ? missing : null}
          required
          autoFocus
          testId="sheet-code"
          example={t("gold.example.code")}
        />
        <TextField
          label={t("gold.sheet.name")}
          value={name}
          onChange={setName}
          error={tried && !name.trim() ? missing : null}
          required
          testId="sheet-name"
          example={t("gold.example.name")}
        />
        <LookupField
          example={t("gold.example.ayar")}
          label={t("gold.sheet.karat")}
          value={String(karat)}
          onChange={(v) => setKarat(Number(v) as Karat)}
          options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
          testId="sheet-karat"
        />
        <NumberField
          example={t("gold.example.weight")}
          label={t("gold.sheet.weight")}
          weigh
          value={weight}
          onChange={setWeight}
          error={tried && grams === null ? t("gold.validation.number") : null}
          testId="sheet-weight"
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-small font-semibold">{t("gold.sheet.parts")}</legend>
        {lines.map((l, i) => (
          <div key={l.key} className="grid items-end gap-2 md:grid-cols-[2fr_1fr_1fr_auto]">
            <LookupField
              example={t("gold.example.item")}
              label={t("gold.sheet.item")}
              value={l.item}
              onChange={(v) => setLine(l.key, { item: v })}
              options={items
                .filter((p) => !p.hidden || p.id === l.item)
                .map((p) => ({ value: p.id, label: [p.name, p.size].filter(Boolean).join(" ") }))}
              testId={`sheet-item-${i}`}
              none
            />
            <NumberField
              example={t("gold.example.count")}
              label={t("gold.sheet.qty")}
              value={l.qty}
              onChange={(v) => setLine(l.key, { qty: v })}
              testId={`sheet-qty-${i}`}
            />
            <NumberField
              example={t("gold.example.count")}
              label={t("gold.sheet.count")}
              value={l.count}
              onChange={(v) => setLine(l.key, { count: v })}
              testId={`sheet-count-${i}`}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("gold.sheet.remove_line")}
              onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        {tried && badLine ? <p className="text-small text-destructive">{t("gold.validation.number")}</p> : null}
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => setLines((all) => [...all, emptyLine((all.at(-1)?.key ?? 0) + 1)])}
          data-testid="sheet-add-line"
        >
          <Plus aria-hidden />
          {t("gold.sheet.add_line")}
        </Button>
      </fieldset>
      <div className="grid gap-4 md:grid-cols-2">
        <LookupField
          example={t("gold.example.plating")}
          label={t("gold.sheet.plating")}
          value={plating}
          onChange={setPlating}
          options={[
            { value: "", label: t("gold.sheet.none") },
            ...(platings.data ?? [])
              .filter((p) => !p.hidden || p.id === plating)
              .map((p) => ({ value: p.id, label: p.name })),
          ]}
          testId="sheet-plating"
        />
        <NumberField
          example={t("gold.example.count")}
          entry="weight"
          label={t("gold.sheet.plating_qty")}
          value={platingQty}
          onChange={setPlatingQty}
          testId="sheet-plating-qty"
        />
        <NumberField
          example={t("gold.example.amount")}
          entry="money"
          label={t("gold.sheet.other")}
          value={other}
          onChange={setOther}
          testId="sheet-other"
        />
        <LookupField
          example={t("gold.example.making_mode")}
          label={t("gold.sheet.making_mode")}
          value={mode}
          onChange={(v) => setMode(v as Mode)}
          options={MODES.map((m) => ({ value: m, label: t(`gold.sheet.making_mode.${m}`) }))}
          testId="sheet-making-mode"
        />
        <NumberField
          example={t("gold.example.wage")}
          entry="money"
          label={t("gold.sheet.making")}
          value={making}
          onChange={setMaking}
          testId="sheet-making"
        />
        <NumberField
          example={t("gold.example.percent")}
          entry="percent"
          label={t("gold.sheet.profit_pct")}
          value={profit}
          onChange={setProfit}
          testId="sheet-profit"
        />
        <NumberField
          example={t("gold.example.percent")}
          entry="percent"
          label={t("gold.sheet.gold_profit_pct")}
          value={goldProfit}
          onChange={setGoldProfit}
          testId="sheet-gold-profit"
        />
        <NumberField
          example={t("gold.example.amount")}
          entry="money"
          label={t("gold.sheet.rounding_to")}
          value={rounding}
          onChange={setRounding}
          testId="sheet-rounding"
        />
      </div>
    </FormDialog>
  );
}

/** Put a sheet's wage and stone charge on tagged pieces in stock. */
function ApplyDialog({ sheet, onClose }: { sheet: Worksheet; onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const tags = useGoldQuery("gold.tag.list", {});
  const apply = useGoldMutation("gold.worksheet.apply");
  const [picked, setPicked] = useState<readonly string[]>([]);
  const inStock = (tags.data ?? []).filter((x) => x.status === "in_stock");

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${t("gold.sheet.apply")} ${sheet.code}`}
      description={t("gold.sheet.apply_hint")}
      submitLabel={t("gold.sheet.apply")}
      pending={apply.isPending || picked.length === 0}
      onSubmit={() =>
        apply.mutate(
          { id: sheet.id, tag_ids: [...picked] },
          {
            onSuccess: (r) => {
              toast.add({ title: t("gold.sheet.applied", { count: r.count }), type: "success" });
              onClose();
            },
            onError: (e) => toast.add({ title: errorText(e), type: "error" }),
          },
        )
      }
      testId="apply-dialog"
    >
      {inStock.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("gold.sheet.no_pieces")}</p>
      ) : (
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {inStock.map((x) => (
            <li key={x.id}>
              <label className="flex items-center gap-2 text-small">
                <Checkbox
                  checked={picked.includes(x.id)}
                  onCheckedChange={(on) => setPicked((all) => (on ? [...all, x.id] : all.filter((id) => id !== x.id)))}
                />
                <span className="font-medium">{x.tag}</span>
                <span className="text-muted-foreground">
                  {x.name} · {g.grams(x.weight)}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </FormDialog>
  );
}

/** The computed price of one sheet, part by part. */
function Breakdown({ sheet }: { sheet: Worksheet }) {
  const t = useT();
  const g = useGoldFormat();
  const r = sheet.result;
  return (
    <Panel title={`${sheet.code} · ${sheet.name}`} testId="sheet-breakdown">
      {r.lines.length ? (
        <ul className="flex flex-col gap-1 text-small text-muted-foreground">
          {r.lines.map((l, i) => (
            <li key={`${l.item_id}-${i}`} className="flex justify-between gap-4">
              <span>
                {[l.name, l.size].filter(Boolean).join(" ")} × {l.qty}
              </span>
              <span className="tabular-nums">{g.minor(l.total_minor)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <dl className="flex flex-col gap-1 text-small">
        {[...ROWS, ...TAIL].map((k) => (
          <div key={k} className={cn("flex justify-between gap-4", k === "total_minor" && "font-semibold")}>
            <dt>{t(`gold.sheet.part.${k}`)}</dt>
            <dd className="tabular-nums" data-testid={`sheet-${k}`}>
              {g.minor(r[k])}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

/** Jewel pricing sheets: stone and pearl price list, priced sheets, and applying one to pieces. */
export function WorksheetScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const sheets = useGoldQuery("gold.worksheet.list", {});
  const prices = useGoldQuery("gold.price.list", {});
  const [editing, setEditing] = useState<Worksheet | "new" | null>(null);
  const [price, setPrice] = useState<PriceItem | "new" | null>(null);
  const [applying, setApplying] = useState<Worksheet | null>(null);
  const [shown, setShown] = useState("");
  useNewKey(() => setEditing("new"), editing === null && price === null && applying === null);
  const current = sheets.data?.find((s) => s.id === shown);

  const sheetColumns: DataColumn<Worksheet>[] = [
    { id: "code", header: t("gold.sheet.code"), cell: (s) => s.code, sortValue: (s) => s.code },
    {
      id: "name",
      header: t("gold.sheet.name"),
      cell: (s) => <span className="font-medium">{s.name}</span>,
      sortValue: (s) => s.name,
    },
    {
      id: "weight",
      header: t("gold.sheet.weight"),
      cell: (s) => (
        <span className="tabular-nums">
          {fmt.number(s.weight)} · {g.karat(s.karat)}
        </span>
      ),
      sortValue: (s) => Number(s.weight),
      align: "end",
    },
    {
      id: "total",
      header: t("gold.sheet.part.total_minor"),
      cell: (s) => <span className="tabular-nums">{g.minor(s.result.total_minor)}</span>,
      sortValue: (s) => Number(s.result.total_minor),
      align: "end",
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (s) => (
        <span className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setShown(s.id)}>
            {t("gold.sheet.view")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(s)}>
            <Pencil aria-hidden />
            {t("gold.coin.edit")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setApplying(s)}>
            <Tag aria-hidden />
            {t("gold.sheet.apply")}
          </Button>
        </span>
      ),
      align: "end",
    },
  ];

  const priceColumns: DataColumn<PriceItem>[] = [
    {
      id: "name",
      header: t("gold.sheet.item_name"),
      cell: (p) => (
        <span className="font-medium">
          {p.name}
          {p.hidden ? <span className="text-muted-foreground"> ({t("gold.coin.hidden")})</span> : null}
        </span>
      ),
      sortValue: (p) => p.name,
    },
    {
      id: "group",
      header: t("gold.sheet.group"),
      cell: (p) => t(`gold.sheet.group.${p.group}`),
      sortValue: (p) => p.group,
    },
    { id: "size", header: t("gold.sheet.size"), cell: (p) => p.size || "—", sortValue: (p) => p.size },
    { id: "unit", header: t("gold.sheet.unit"), cell: (p) => t(`gold.sheet.unit.${p.unit}`), sortValue: (p) => p.unit },
    {
      id: "buy",
      header: t("gold.sheet.buy"),
      cell: (p) => <span className="tabular-nums">{g.amount(p.buy)}</span>,
      sortValue: (p) => Number(p.buy.minor),
      align: "end",
    },
    {
      id: "sell",
      header: t("gold.sheet.sell"),
      cell: (p) => <span className="tabular-nums">{g.amount(p.sell)}</span>,
      sortValue: (p) => Number(p.sell.minor),
      align: "end",
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (p) => (
        <Button size="sm" variant="outline" onClick={() => setPrice(p)}>
          <Pencil aria-hidden />
          {t("gold.coin.edit")}
        </Button>
      ),
      align: "end",
    },
  ];

  return (
    <Screen
      wide
      title={t("gold.sheet.title")}
      description={t("gold.sheet.description")}
      actions={
        <Button onClick={() => setEditing("new")} data-testid="sheet-new">
          <Plus aria-hidden />
          {t("gold.sheet.add")}
        </Button>
      }
      testId="gold-worksheet"
    >
      <Panel title={t("gold.sheet.sheets")}>
        <QueryState
          pending={sheets.isPending}
          error={sheets.error ? errorText(sheets.error) : null}
          onRetry={() => sheets.refetch()}
          rows={4}
        >
          <DataTable
            viewKey="gold-worksheet-1"
            testId="sheet-table"
            caption={t("gold.sheet.sheets")}
            columns={sheetColumns}
            rows={sheets.data ?? []}
            rowId={(s) => s.id}
            searchText={(s) => `${s.code} ${s.name}`}
            emptyText={t("gold.sheet.empty")}
          />
        </QueryState>
      </Panel>
      {current ? <Breakdown sheet={current} /> : null}
      <Panel
        title={t("gold.sheet.prices")}
        actions={
          <Button variant="outline" size="sm" onClick={() => setPrice("new")} data-testid="price-add">
            <Plus aria-hidden />
            {t("gold.sheet.price_add")}
          </Button>
        }
      >
        <QueryState
          pending={prices.isPending}
          error={prices.error ? errorText(prices.error) : null}
          onRetry={() => prices.refetch()}
          rows={4}
        >
          <DataTable
            viewKey="gold-worksheet-2"
            testId="price-table"
            caption={t("gold.sheet.prices")}
            columns={priceColumns}
            rows={prices.data ?? []}
            rowId={(p) => p.id}
            searchText={(p) => `${p.name} ${p.size}`}
            emptyText={t("gold.sheet.price_empty")}
          />
        </QueryState>
      </Panel>
      {price ? <PriceDialog item={price === "new" ? null : price} onClose={() => setPrice(null)} /> : null}
      {editing ? (
        <SheetDialog
          sheet={editing === "new" ? null : editing}
          items={prices.data ?? []}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {applying ? <ApplyDialog sheet={applying} onClose={() => setApplying(null)} /> : null}
    </Screen>
  );
}
