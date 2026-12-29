import {
  decCmp,
  decNeg,
  decStr,
  type DecStr,
  type Item,
  isoDate,
  parseUserDecimal,
  type StockTransfer,
  type Warehouse,
} from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  QueryState,
  StatusChip,
  ToggleGroup,
  ToggleGroupItem,
  useToast,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowLeftRight, Pencil, Plus, Trash2, Warehouse as WarehouseIcon } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { useCostHidden, useExample, useShop, useUnitName, warehouseName } from "../shop";
import { amountError, DateBox, FormDialog, ReasonDialog, Screen, SelectField, TextField, toMinor } from "../ui";
import { useAskDelete } from "./ask-delete";
import { useSeesCost } from "./staff";

/** The warehouses, and stock per item in each. */
export function useWarehouses() {
  const t = useT();
  const list = useCoreQuery("core.warehouse.list", {});
  const levels = useCoreQuery("core.stock.levels", {});
  const all = (list.data ?? []).map((w) => ({ ...w, name: warehouseName(w, t) }));
  const stock = new Map((levels.data ?? []).map((l) => [`${l.warehouse_id}:${l.item_id}`, l.on_hand]));
  return {
    query: list,
    all,
    active: all.filter((w) => w.active),
    main: all.find((w) => w.is_default),
    onHand: (warehouse: string, item: string): DecStr => stock.get(`${warehouse}:${item}`) ?? ("0" as DecStr),
  };
}

/** Which warehouse; shown only when the shop has more than one. */
export function WarehousePicker({
  value,
  onChange,
  label,
  className,
  all,
}: {
  value: string;
  onChange: (id: string) => void;
  label?: string;
  /** Adds "all warehouses", with an empty id. */
  all?: boolean;
  className?: string;
}) {
  const t = useT();
  const { active } = useWarehouses();
  if (active.length < 2) return null;
  return (
    <SelectField
      className={className}
      label={label ?? t("core.warehouse.one")}
      value={value || (all ? "all" : (active[0]?.id ?? ""))}
      onChange={(id) => onChange(id === "all" ? "" : id)}
      options={[
        ...(all ? [{ value: "all", label: t("core.warehouse.all") }] : []),
        ...active.map((w) => ({ value: w.id, label: w.name })),
      ]}
    />
  );
}

function WarehouseDialog({ warehouse, onClose }: { warehouse?: Warehouse; onClose: () => void }) {
  const example = useExample();
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.warehouse.save");
  const server = useFieldErrors(save.error);
  const [name, setName] = useState(warehouse?.name ?? "");
  const [address, setAddress] = useState(warehouse?.address ?? "");
  const [tried, setTried] = useState(false);
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(warehouse ? "core.warehouse.edit" : "core.warehouse.new")}
      submitLabel={t("core.common.save")}
      pending={save.isPending}
      testId="warehouse-dialog"
      onSubmit={() => {
        setTried(true);
        if (!name.trim() || save.isPending) return;
        save.mutate(
          { id: warehouse?.id, name: name.trim(), address: address.trim() },
          { onSuccess: onClose, onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
        );
      }}
    >
      <TextField
        label={t("core.warehouse.name")}
        value={name}
        onChange={setName}
        required
        autoFocus
        error={(tried && !name.trim() ? t("core.validation.required") : null) ?? server.name}
        example={t("core.example.warehouse")}
      />
      <TextField
        label={t("core.warehouse.address")}
        value={address}
        onChange={setAddress}
        example={example("address")}
      />
    </FormDialog>
  );
}

/** Where the goods are: one card per warehouse with what it holds. */
export function WarehousesScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const { query, all } = useWarehouses();
  const save = useCoreMutation("core.warehouse.save");
  const remove = useCoreMutation("core.warehouse.delete");
  const shop = useShop();
  // the storekeeper keeps the goods: no worth of them, and removing a warehouse is the owner's
  const full = useSeesCost();
  const [askDelete, askDialog] = useAskDelete();
  const costHidden = useCostHidden();
  const [editing, setEditing] = useState<Warehouse | "new" | null>(null);
  const patch = (w: Warehouse, change: { is_default?: boolean; active?: boolean }) =>
    save.mutate(
      { id: w.id, name: w.name, ...change },
      { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
    );

  return (
    <Screen
      title={t("core.nav.warehouses")}
      description={t("core.warehouse.description")}
      actions={
        <Button onClick={() => setEditing("new")} data-testid="warehouse-new">
          <Plus aria-hidden />
          {t("core.warehouse.new")}
        </Button>
      }
    >
      <QueryState
        pending={query.isPending}
        error={query.error ? errorText(query.error) : null}
        onRetry={() => query.refetch()}
        rows={3}
      >
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="warehouse-list">
          {all.map((w) => (
            <li key={w.id} className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground">
              <div className="flex items-start justify-between gap-2">
                <span className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
                    <WarehouseIcon aria-hidden className="size-5" />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    {shop ? (
                      <Link
                        to="/warehouses/$id"
                        params={{ id: w.id }}
                        className="inline-flex min-h-11 items-center truncate font-semibold underline-offset-4 hover:underline"
                      >
                        {w.name}
                      </Link>
                    ) : (
                      <span className="truncate font-semibold">{w.name}</span>
                    )}
                    <span className="truncate text-caption text-muted-foreground">
                      {w.address || <bdi dir="ltr">{w.code}</bdi>}
                    </span>
                  </span>
                </span>
                {w.is_default ? <StatusChip tone="info">{t("core.warehouse.default")}</StatusChip> : null}
                {w.active ? null : <StatusChip tone="neutral">{t("core.warehouse.off")}</StatusChip>}
              </div>
              <dl className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-caption text-muted-foreground">{t("core.warehouse.items")}</dt>
                  <dd className="text-h3">
                    <Amount value={fmt.number(w.items)} />
                  </dd>
                </div>
                {full && !costHidden ? (
                  <div>
                    <dt className="text-caption text-muted-foreground">{t("core.warehouse.value")}</dt>
                    <dd className="text-h3">
                      <Amount value={money.amount(w.value)} />
                    </dd>
                  </div>
                ) : null}
              </dl>
              <div className="flex flex-wrap gap-1">
                <Button variant="ghost" size="sm" onClick={() => setEditing(w)}>
                  <Pencil aria-hidden />
                  {t("core.warehouse.edit")}
                </Button>
                {w.is_default ? null : (
                  <>
                    {w.active ? (
                      <Button variant="ghost" size="sm" onClick={() => patch(w, { is_default: true })}>
                        {t("core.warehouse.make_default")}
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="sm" onClick={() => patch(w, { active: !w.active })}>
                      {t(w.active ? "core.warehouse.turn_off" : "core.warehouse.turn_on")}
                    </Button>
                    {shop && full ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid="warehouse-delete"
                        disabled={remove.isPending}
                        onClick={() =>
                          askDelete(w.name, () =>
                            remove.mutate(
                              { id: w.id },
                              {
                                onSuccess: () => toast.add({ title: t("core.warehouse.deleted"), type: "success" }),
                                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                              },
                            ),
                          )
                        }
                      >
                        <Trash2 aria-hidden />
                        {t("core.warehouse.delete")}
                      </Button>
                    ) : null}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </QueryState>
      {editing ? (
        <WarehouseDialog warehouse={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />
      ) : null}
      {askDialog}
    </Screen>
  );
}

const itemOptions = (items: readonly Item[]) =>
  items
    .filter((i) => i.active && i.tracked !== false)
    .map((i) => ({ value: i.id, label: i.name, search: `${i.name} ${i.code} ${i.barcode}` }));

interface TransferRow {
  key: number;
  item: string;
  qty: string;
}

function TransferDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const items = useCoreQuery("core.item.list", {}).data ?? [];
  const { active, main, onHand } = useWarehouses();
  const save = useCoreMutation("core.stocktransfer.save");
  const [from, setFrom] = useState(main?.id ?? "");
  const [to, setTo] = useState(active.find((w) => w.id !== main?.id)?.id ?? "");
  const [date, setDate] = useState<string>(workingDate());
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<TransferRow[]>([{ key: 0, item: "", qty: "" }]);
  const [tried, setTried] = useState(false);
  const places = active.map((w) => ({ value: w.id, label: w.name }));
  const patch = (key: number, change: Partial<TransferRow>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const checked = rows.map((r) => {
    const qty = parseUserDecimal(r.qty);
    const have = onHand(from, r.item);
    const bad = !qty || decCmp(qty, "0") <= 0;
    return { ...r, qty, have, bad, short: !bad && Boolean(r.item) && decCmp(qty as string, have) > 0 };
  });

  const submit = () => {
    setTried(true);
    if (save.isPending || from === to || checked.some((r) => !r.item || r.bad || r.short)) return;
    save.mutate(
      {
        from_id: from,
        to_id: to,
        date: isoDate(date),
        notes: notes.trim() || null,
        lines: checked.map((r) => ({ item_id: r.item, qty: r.qty as DecStr })),
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("core.transfer.saved_toast", { number: r.number }), type: "success" });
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
      title={t("core.transfer.new")}
      description={t("core.transfer.hint")}
      submitLabel={t("core.transfer.save")}
      pending={save.isPending}
      testId="transfer-dialog"
      onSubmit={submit}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <SelectField label={t("core.transfer.from")} value={from} onChange={setFrom} options={places} required />
        <SelectField
          label={t("core.transfer.to")}
          value={to}
          onChange={setTo}
          options={places}
          required
          error={from === to ? t("core.error.transfer.same") : null}
        />
        <TextField type="date" label={t("core.invoice.date")} value={date} onChange={setDate} warnDate />
      </div>
      <ul className="flex flex-col gap-2">
        {checked.map((r, i) => {
          const item = items.find((x) => x.id === r.item);
          return (
            <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_7rem_auto] items-start gap-2">
              <SelectField
                label={t("core.invoice.item")}
                searchable
                value={r.item}
                onChange={(v) => patch(r.key, { item: v })}
                options={itemOptions(items)}
                placeholder={t("core.common.choose")}
                error={tried && !r.item ? t("core.validation.required") : null}
              />
              <TextField
                label={t("core.invoice.qty")}
                value={rows[i]?.qty ?? ""}
                onChange={(v) => patch(r.key, { qty: v })}
                inputMode="decimal"
                entry="number"
                example={t("core.example.qty")}
                hint={item ? t("core.transfer.have", { qty: fmt.number(r.have), unit: unitName(item) }) : undefined}
                error={r.short ? t("core.transfer.short") : tried && r.bad ? t("core.validation.number") : null}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mt-6"
                aria-label={t("core.transfer.remove_line")}
                disabled={rows.length === 1}
                onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => setRows((all) => [...all, { key: (all.at(-1)?.key ?? 0) + 1, item: "", qty: "" }])}
      >
        <Plus aria-hidden />
        {t("core.transfer.add_line")}
      </Button>
      <TextField
        label={t("core.transfer.notes")}
        value={notes}
        onChange={setNotes}
        example={t("core.example.transfer_note")}
      />
    </FormDialog>
  );
}

/** Goods moved between warehouses, newest first. */
export function TransfersScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const { active } = useWarehouses();
  const list = useCoreQuery("core.stocktransfer.list", {});
  const undo = useCoreMutation("core.stocktransfer.void");
  const [creating, setCreating] = useState(false);
  const [undoing, setUndoing] = useState<StockTransfer | null>(null);
  const name = (n: string) => warehouseName({ name: n }, t);
  const columns: DataColumn<StockTransfer>[] = [
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => <bdi dir="ltr">{r.number}</bdi>,
      sortValue: (r) => r.number,
    },
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "route",
      header: t("core.transfer.route"),
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          {name(r.from_name)}
          <ArrowLeft aria-hidden className="size-4 text-muted-foreground ltr:rotate-180" />
          {name(r.to_name)}
        </span>
      ),
    },
    {
      id: "lines",
      header: t("core.transfer.goods"),
      cell: (r) => (
        <ul>
          {r.lines.map((l) => (
            <li key={l.item_id}>
              {fmt.number(l.qty)} × {l.item_name}
            </li>
          ))}
        </ul>
      ),
    },
    {
      id: "state",
      header: t("core.invoice.status"),
      cell: (r) =>
        r.voided ? (
          <StatusChip tone="loss">{t("core.transfer.undone")}</StatusChip>
        ) : (
          <StatusChip tone="posted">{t("core.transfer.done")}</StatusChip>
        ),
    },
  ];
  return (
    <Screen
      title={t("core.nav.transfers")}
      description={t("core.transfer.description")}
      actions={
        <Button onClick={() => setCreating(true)} disabled={active.length < 2} data-testid="transfer-new">
          <ArrowLeftRight aria-hidden />
          {t("core.transfer.new")}
        </Button>
      }
    >
      {active.length === 1 ? (
        <p className="rounded-xl border border-dashed p-4 text-muted-foreground">{t("core.transfer.need_two")}</p>
      ) : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={6}
      >
        <DataTable
          testId="transfer-table"
          viewKey="transfers"
          caption={t("core.nav.transfers")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.from_name} ${r.to_name} ${r.lines.map((l) => l.item_name).join(" ")}`}
          rowMenu={(r) => (r.voided ? [] : [{ label: t("core.transfer.undo"), onRun: () => setUndoing(r) }])}
          emptyText={t("core.transfer.empty")}
        />
      </QueryState>
      {creating ? <TransferDialog onClose={() => setCreating(false)} /> : null}
      {undoing ? (
        <ReasonDialog
          title={t("core.transfer.undo")}
          description={t("core.transfer.undo_hint", { number: undoing.number })}
          submitLabel={t("core.transfer.undo")}
          pending={undo.isPending}
          testId="transfer-undo"
          onClose={() => setUndoing(null)}
          onSubmit={(reason) =>
            undo.mutate(
              { id: undoing.id, reason },
              {
                onSuccess: () => setUndoing(null),
                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
              },
            )
          }
        />
      ) : null}
    </Screen>
  );
}

const REASONS = ["broken", "lost", "used", "gift", "found", "mistake"] as const;

/** Correct the stock of one item in plain words: less or more, how many, why. */
export function AdjustDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const { main, onHand } = useWarehouses();
  const save = useCoreMutation("core.stockcount.quick");
  const [warehouse, setWarehouse] = useState("");
  const [way, setWay] = useState<"less" | "more">("less");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState<string>(workingDate());
  const [cost, setCost] = useState("");
  const [tried, setTried] = useState(false);
  const place = warehouse || (main?.id ?? "");
  const amount = parseUserDecimal(qty);
  const bad = !amount || decCmp(amount, "0") <= 0;
  const have = onHand(place, item.id);
  const short = !bad && way === "less" && decCmp(amount as string, have) > 0;
  const unitCost = way === "more" && cost.trim() ? toMinor(cost, baseUnit()) : null;
  const badCost = way === "more" && cost.trim() ? amountError(cost, baseUnit(), true) : null;
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.adjust.title")}
      description={item.name}
      submitLabel={t("core.adjust.save")}
      pending={save.isPending}
      testId="adjust-dialog"
      onSubmit={() => {
        setTried(true);
        if (bad || short || badCost || save.isPending) return;
        save.mutate(
          {
            item_id: item.id,
            warehouse_id: place,
            change: decStr(way === "less" ? decNeg(amount as string) : (amount as string)),
            reason: reason.trim(),
            date: isoDate(date),
            ...(unitCost ? { unit_cost_minor: unitCost } : {}),
          },
          {
            onSuccess: () => {
              toast.add({ title: t("core.adjust.saved_toast"), type: "success" });
              onClose();
            },
            onError: (e) => toast.add({ title: errorText(e), type: "error" }),
          },
        );
      }}
    >
      <WarehousePicker value={place} onChange={setWarehouse} />
      <ToggleGroup
        value={[way]}
        onValueChange={(v) => {
          const next = v[0];
          if (next === "less" || next === "more") setWay(next);
        }}
        aria-label={t("core.adjust.title")}
        className="grid w-full grid-cols-2"
      >
        <ToggleGroupItem value="less" className="min-h-11">
          {t("core.adjust.less")}
        </ToggleGroupItem>
        <ToggleGroupItem value="more" className="min-h-11">
          {t("core.adjust.more")}
        </ToggleGroupItem>
      </ToggleGroup>
      <TextField
        label={t("core.adjust.qty")}
        value={qty}
        onChange={setQty}
        inputMode="decimal"
        entry="number"
        required
        autoFocus
        hint={t("core.transfer.have", { qty: fmt.number(have), unit: unitName(item) })}
        error={short ? t("core.transfer.short") : tried && bad ? t("core.validation.number") : null}
        example={t("core.example.qty")}
      />
      {way === "more" ? (
        <TextField
          label={t("core.adjust.unit_cost")}
          value={cost}
          onChange={setCost}
          inputMode="decimal"
          entry="money"
          hint={t("core.adjust.unit_cost_hint")}
          error={badCost ? t(badCost) : null}
          example={t("core.example.amount")}
        />
      ) : null}
      <label className="flex flex-col gap-1.5 text-small font-medium">
        {t("core.invoice.date")}
        <DateBox value={date} onChange={setDate} />
      </label>
      <TextField
        label={t("core.adjust.reason")}
        value={reason}
        onChange={setReason}
        suggestions={REASONS.map((r) => t(`core.adjust.reason_${r}`))}
        example={t("core.adjust.reason_broken")}
      />
    </FormDialog>
  );
}
