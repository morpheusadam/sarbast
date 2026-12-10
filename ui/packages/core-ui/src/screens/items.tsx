import {
  decCmp,
  decIsZero,
  decStr,
  decSub,
  intStr,
  type Item,
  type ItemUnit,
  parseUserDecimal,
  type StockMove,
} from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  Input,
  Progress,
  QueryState,
  StatCard,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AlertTriangle, Boxes, ClipboardCheck, PackagePlus, Save } from "lucide-react";
import { useMemo, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney } from "../lib";
import { amountError, FormDialog, Panel, Screen, SelectField, TextField, toMinor } from "../ui";

const UNITS: readonly ItemUnit[] = ["piece", "gram", "box", "kg", "meter"];

function isLow(i: Item): boolean {
  return decCmp(i.on_hand, i.reorder_level) <= 0;
}

function ItemDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useCoreMutation("core.item.create");
  const server = useFieldErrors(create.error);
  const [f, setF] = useState({
    name: "",
    code: "",
    category: "",
    unit: "piece" as ItemUnit,
    price: "",
    cost: "",
    reorder: "0",
    barcode: "",
  });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const priceKey = amountError(f.price, "IQD", true);
  const costKey = f.cost.trim() ? amountError(f.cost, "IQD", true) : null;
  const reorderOk = parseUserDecimal(f.reorder || "0") !== null;
  const errors = {
    name: (tried && !f.name.trim() ? t("core.error.item.name_required") : null) ?? server.name ?? null,
    code: (tried && !f.code.trim() ? t("core.validation.required") : null) ?? server.code ?? null,
    price: tried && priceKey ? t(priceKey) : null,
    cost: tried && costKey ? t(costKey) : null,
    reorder: tried && !reorderOk ? t("core.validation.number") : null,
  };

  const submit = () => {
    setTried(true);
    if (!f.name.trim() || !f.code.trim() || priceKey || costKey || !reorderOk) return;
    create.mutate(
      {
        name: f.name.trim(),
        code: f.code.trim(),
        category: f.category,
        unit: f.unit,
        price_minor: toMinor(f.price, "IQD") ?? intStr("0"),
        cost_minor: toMinor(f.cost || "0", "IQD") ?? intStr("0"),
        reorder_level: decStr(parseUserDecimal(f.reorder || "0") ?? "0"),
        barcode: f.barcode,
      },
      {
        onSuccess: (item) => {
          toast.add({ title: t("core.item.created_toast", { name: item.name }), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("core.item.new")}
      submitLabel={t("core.common.save")}
      pending={create.isPending}
      onSubmit={submit}
      wide
      testId="item-dialog"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.item.name")}
          value={f.name}
          onChange={(v) => set({ name: v })}
          required
          error={errors.name}
          autoFocus
        />
        <TextField
          label={t("core.item.code")}
          value={f.code}
          onChange={(v) => set({ code: v })}
          required
          dir="ltr"
          error={errors.code}
        />
        <TextField label={t("core.item.category")} value={f.category} onChange={(v) => set({ category: v })} />
        <SelectField
          label={t("core.item.unit")}
          value={f.unit}
          onChange={(v) => set({ unit: v as ItemUnit })}
          options={UNITS.map((u) => ({ value: u, label: t(`core.unit.${u}`) }))}
        />
        <TextField
          label={t("core.item.price")}
          value={f.price}
          onChange={(v) => set({ price: v })}
          inputMode="decimal"
          dir="ltr"
          required
          error={errors.price}
        />
        <TextField
          label={t("core.item.cost")}
          value={f.cost}
          onChange={(v) => set({ cost: v })}
          inputMode="decimal"
          dir="ltr"
          error={errors.cost}
        />
        <TextField
          label={t("core.item.reorder_level")}
          value={f.reorder}
          onChange={(v) => set({ reorder: v })}
          inputMode="decimal"
          dir="ltr"
          error={errors.reorder}
        />
        <TextField label={t("core.item.barcode")} value={f.barcode} onChange={(v) => set({ barcode: v })} dir="ltr" />
      </div>
    </FormDialog>
  );
}

/** Products and services with price, cost, stock and reorder warnings. */
export function ItemsScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const list = useCoreQuery("core.item.list", {});
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { new?: string; stock?: string };
  const [creatingState, setCreating] = useState(false);
  const creating = creatingState || Boolean(search.new);
  const closeCreate = () => {
    setCreating(false);
    if (search.new) navigate({ to: "/items", search: {}, replace: true });
  };
  const categories = [...new Set((list.data ?? []).map((i) => i.category).filter(Boolean))];

  const columns: DataColumn<Item>[] = [
    {
      id: "code",
      header: t("core.item.code"),
      cell: (r) => (
        <bdi dir="ltr" className="text-muted-foreground">
          {r.code}
        </bdi>
      ),
      sortValue: (r) => r.code,
    },
    {
      id: "name",
      header: t("core.item.name"),
      cell: (r) => <span className="font-medium">{r.name}</span>,
      sortValue: (r) => r.name,
    },
    {
      id: "category",
      header: t("core.item.category"),
      cell: (r) => r.category,
      sortValue: (r) => r.category,
      hideable: true,
    },
    {
      id: "price",
      header: t("core.item.price"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.price)} />,
      sortValue: (r) => money.key(r.price),
    },
    {
      id: "cost",
      header: t("core.item.cost"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.cost)} className="text-muted-foreground" />,
      sortValue: (r) => money.key(r.cost),
      hideable: true,
    },
    {
      id: "on_hand",
      header: t("core.item.on_hand"),
      align: "end",
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          {isLow(r) ? <AlertTriangle aria-label={t("core.item.low")} className="size-3.5 text-warning" /> : null}
          <Amount value={fmt.number(r.on_hand)} tone={isLow(r) ? "warning" : "neutral"} />
          <span className="text-caption text-muted-foreground">{t(`core.unit.${r.unit}`)}</span>
        </span>
      ),
      sortValue: (r) => Number(r.on_hand),
    },
    {
      id: "barcode",
      header: t("core.item.barcode"),
      cell: (r) => <bdi dir="ltr">{r.barcode}</bdi>,
      hideable: true,
      defaultHidden: true,
    },
  ];

  return (
    <Screen
      title={t("core.item.title")}
      description={t("core.item.description")}
      actions={
        <Button onClick={() => setCreating(true)} data-testid="item-new">
          <PackagePlus aria-hidden />
          {t("core.item.new")}
        </Button>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        <DataTable
          testId="item-table"
          initialFacets={search.stock ? { stock: search.stock } : {}}
          caption={t("core.item.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.name} ${r.code} ${r.barcode} ${r.category}`}
          filters={[
            {
              id: "category",
              label: t("core.item.category"),
              value: (r) => r.category,
              options: categories.map((c) => ({ value: c, label: c })),
            },
            {
              id: "stock",
              label: t("core.item.stock_filter"),
              value: (r) => (isLow(r) ? "low" : "ok"),
              options: [
                { value: "low", label: t("core.item.low") },
                { value: "ok", label: t("core.item.in_stock") },
              ],
            },
          ]}
          initialSort={{ id: "name", desc: false }}
          emptyText={t("core.item.empty")}
        />
      </QueryState>
      {creating ? <ItemDialog onClose={closeCreate} /> : null}
    </Screen>
  );
}

/** Stock overview: value, low-stock list and the movement journal. */
export function StockScreen() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const items = useCoreQuery("core.item.list", {});
  const moves = useCoreQuery("core.stock.moves", {});
  const low = (items.data ?? []).filter(isLow);

  const columns: DataColumn<StockMove>[] = [
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "item",
      header: t("core.invoice.item"),
      cell: (r) => <span className="font-medium">{r.item_name}</span>,
      sortValue: (r) => r.item_name,
    },
    {
      id: "doc",
      header: t("core.invoice.number"),
      cell: (r) => <bdi dir="ltr">{r.doc_no}</bdi>,
      sortValue: (r) => r.doc_no,
    },
    {
      id: "kind",
      header: t("core.money.kind"),
      cell: (r) => (
        <StatusChip tone={r.kind === "in" ? "profit" : r.kind === "out" ? "loss" : "warning"}>
          {t(`core.stock.kind.${r.kind}`)}
        </StatusChip>
      ),
      sortValue: (r) => r.kind,
    },
    {
      id: "qty",
      header: t("core.invoice.qty"),
      align: "end",
      cell: (r) => <Amount value={fmt.number(r.qty)} tone={r.qty.startsWith("-") ? "loss" : "neutral"} />,
      sortValue: (r) => Number(r.qty),
    },
  ];

  return (
    <Screen title={t("core.stock.title")} description={t("core.stock.description")}>
      <QueryState
        pending={items.isPending}
        error={items.error ? errorText(items.error) : null}
        onRetry={() => items.refetch()}
        rows={2}
      >
        <div className="grid gap-3 md:grid-cols-3">
          <StatCard
            label={t("core.stock.items")}
            icon={Boxes}
            value={<Amount value={fmt.number(items.data?.length ?? 0)} />}
          />
          <StatCard
            label={t("core.stock.low")}
            icon={AlertTriangle}
            value={<Amount value={fmt.number(low.length)} tone={low.length ? "warning" : "neutral"} />}
          />
          <StatCard
            label={t("core.stock.moves_count")}
            icon={ClipboardCheck}
            value={<Amount value={fmt.number(moves.data?.length ?? 0)} />}
          />
        </div>
        {low.length > 0 ? (
          <Panel title={t("core.stock.low_title")} testId="stock-low">
            <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {low.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-small">
                  <span className="truncate font-medium">{i.name}</span>
                  <span className="text-muted-foreground">
                    <Amount value={fmt.number(i.on_hand)} tone="warning" /> /{" "}
                    <Amount value={fmt.number(i.reorder_level)} />
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
      </QueryState>
      <QueryState
        pending={moves.isPending}
        error={moves.error ? errorText(moves.error) : null}
        onRetry={() => moves.refetch()}
        rows={6}
      >
        <DataTable
          testId="stock-moves"
          caption={t("core.stock.moves")}
          columns={columns}
          rows={moves.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.item_name} ${r.doc_no}`}
          filters={[
            {
              id: "kind",
              label: t("core.money.kind"),
              value: (r) => r.kind,
              options: (["in", "out", "adjust"] as const).map((k) => ({ value: k, label: t(`core.stock.kind.${k}`) })),
            },
          ]}
          initialSort={{ id: "date", desc: true }}
          emptyText={t("core.stock.empty")}
        />
      </QueryState>
    </Screen>
  );
}

/** Physical stock count: type what is on the shelf, see differences, save or post. */
export function StockCountScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const count = useCoreQuery("core.stockcount.get", {});
  const save = useCoreMutation("core.stockcount.save");
  const [values, setValues] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");

  const lines = useMemo(() => count.data?.lines ?? [], [count.data]);
  const done = lines.filter((l) => parseUserDecimal(values[l.item_id] ?? l.counted ?? "") !== null).length;
  const shown = useMemo(
    () => lines.filter((l) => !filter || `${l.name} ${l.code}`.toLowerCase().includes(filter.toLowerCase())),
    [lines, filter],
  );

  const run = (post: boolean) => {
    const payload = lines
      .map((l) => ({ item_id: l.item_id, counted: parseUserDecimal(values[l.item_id] ?? l.counted ?? "") }))
      .filter((l): l is { item_id: string; counted: string } => l.counted !== null)
      .map((l) => ({ item_id: l.item_id, counted: decStr(l.counted) }));
    save.mutate(
      { lines: payload, post },
      {
        onSuccess: () =>
          toast.add({
            title: t(post ? "core.stockcount.posted_toast" : "core.stockcount.saved_toast"),
            type: "success",
          }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <Screen
      title={t("core.stockcount.title")}
      description={t("core.stockcount.description")}
      actions={
        <>
          <Button variant="outline" onClick={() => run(false)} disabled={save.isPending}>
            <Save aria-hidden />
            {t("core.stockcount.save")}
          </Button>
          <Button onClick={() => run(true)} disabled={save.isPending || done === 0}>
            {t("core.stockcount.post")}
          </Button>
        </>
      }
    >
      <QueryState
        pending={count.isPending}
        error={count.error ? errorText(count.error) : null}
        onRetry={() => count.refetch()}
        rows={8}
      >
        <Panel>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-small text-muted-foreground">
              {t("core.stockcount.progress", { done: fmt.number(done), total: fmt.number(lines.length) })}
            </span>
            <Input
              type="search"
              aria-label={t("kit.search")}
              placeholder={t("kit.search")}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="w-full md:w-64"
            />
          </div>
          <Progress
            value={lines.length ? (done / lines.length) * 100 : 0}
            aria-label={t("core.stockcount.progress_label")}
          />
          <ul className="flex flex-col divide-y" data-testid="stockcount-lines">
            {shown.map((l) => {
              const counted = parseUserDecimal(values[l.item_id] ?? l.counted ?? "");
              const diff = counted === null ? null : decSub(counted, l.expected);
              return (
                <li key={l.item_id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{l.name}</span>
                    <span className="text-caption text-muted-foreground">
                      <bdi dir="ltr">{l.code}</bdi> · {t("core.stockcount.expected", { qty: fmt.number(l.expected) })}{" "}
                      {t(`core.unit.${l.unit}`)}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    {diff !== null && !decIsZero(diff) ? (
                      <StatusChip tone={diff.startsWith("-") ? "loss" : "profit"}>
                        <bdi dir="ltr">
                          {diff.startsWith("-") ? "" : "+"}
                          {fmt.number(diff)}
                        </bdi>
                      </StatusChip>
                    ) : diff !== null ? (
                      <StatusChip tone="posted">{t("core.stockcount.match")}</StatusChip>
                    ) : null}
                    <Input
                      aria-label={t("core.stockcount.counted_for", { item: l.name })}
                      inputMode="decimal"
                      dir="ltr"
                      className="w-24 text-end"
                      value={values[l.item_id] ?? l.counted ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [l.item_id]: e.target.value }))}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      </QueryState>
    </Screen>
  );
}
