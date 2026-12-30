import { type DecStr, decNeg, decStr, isoDate, type JournalRow, parseUserDecimal } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, EmptyState, QueryState, StatusChip, Textarea, useToast } from "@sarbast/ui-kit";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { useSeesCost } from "../screens/staff";
import { useWarehouses } from "../screens/warehouses";
import { useUnitName, warehouseName } from "../shop";
import { amountError, DateBox, Facts, Panel, Screen, SelectField, TextField, toMinor } from "../ui";
import { useYearRange } from "../years";
import { type Column, CompanyLine, FormPage, LinkButton, ListTable, PAGE_SIZE, RowAction, Missing } from "./kit";
import { QuickItemDialog } from "./quick-item";

const TONE = { in: "profit", out: "loss", adjust: "draft", transfer: "info" } as const;

/** An adjustment reads as what was counted. The made-up data signs "out"; the server does not. */
const moved = (m: JournalRow & { counted?: string | null }) =>
  m.counted ?? (m.kind === "out" ? m.qty.replace("-", "") : m.qty);

function KindName({ kind }: { kind: JournalRow["kind"] }) {
  const t = useT();
  const label = {
    in: t("core.classic.goods.in"),
    out: t("core.classic.goods.out"),
    adjust: t("core.classic.goods.adjust"),
    transfer: t("core.stock.kind.transfer"),
  }[kind];
  return <StatusChip tone={TONE[kind]}>{label}</StatusChip>;
}

function InvoiceLink({ row, number }: { row: JournalRow; number: string }) {
  return (
    <Link
      to={row.invoice_kind.startsWith("sale") ? "/sales/$id" : "/purchases/$id"}
      params={{ id: row.invoice_id }}
      className="text-primary underline underline-offset-4"
    >
      <bdi dir="ltr">{number}</bdi>
    </Link>
  );
}

export function ClassicMovements() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const year = useYearRange();
  const [page, setPage] = useState(1);
  const found = useCoreQuery("core.stock.journal", { from: year?.from, to: year?.to, page, page_size: PAGE_SIZE });
  const columns: Column<JournalRow>[] = [
    { key: "number", label: t("core.classic.number"), cell: (m) => <bdi dir="ltr">{m.doc_no}</bdi> },
    { key: "date", label: t("core.classic.date"), cell: (m) => fmt.date(m.date) },
    { key: "kind", label: t("core.classic.goods.kind"), cell: (m) => <KindName kind={m.kind} /> },
    { key: "item", label: t("core.classic.product"), cell: (m) => m.item_name },
    {
      key: "warehouse",
      label: t("core.classic.goods.warehouse"),
      cell: (m) => warehouseName({ name: m.warehouse_name }, t),
    },
    { key: "qty", label: t("core.classic.goods.amount"), cell: (m) => fmt.number(moved(m)), end: true },
    {
      key: "invoice",
      label: t("core.classic.goods.invoice"),
      cell: (m) => (m.invoice_id ? <InvoiceLink row={m} number={m.doc_no} /> : "—"),
    },
  ];
  return (
    <Screen
      title={t("core.classic.goods.moves_title")}
      description={<CompanyLine />}
      actions={
        <LinkButton to="/movements/new" primary testId="move-add">
          {`+ ${t("core.classic.goods.add_move")}`}
        </LinkButton>
      }
      testId="classic-movements"
    >
      <QueryState pending={found.isPending} error={found.error ? errorText(found.error) : null}>
        <ListTable
          testId="classic-move-table"
          rows={found.data?.rows ?? []}
          columns={columns}
          rowKey={(m) => m.id}
          page={page}
          total={found.data?.total ?? 0}
          onPage={setPage}
          empty={{
            title: t("core.classic.goods.moves_empty"),
            hint: t("core.classic.goods.moves_empty_hint"),
            action: (
              <LinkButton to="/movements/new" primary>
                {t("core.classic.goods.first_move")}
              </LinkButton>
            ),
          }}
          actions={(m) => (
            <RowAction to={`/movements/${m.id}`} name={m.item_name}>
              {t("core.classic.view")}
            </RowAction>
          )}
        />
      </QueryState>
    </Screen>
  );
}

type Way = "in" | "out" | "adjust";

export function ClassicMovementNew() {
  const items = useCoreQuery("core.item.list", {});
  const { query, active, main } = useWarehouses();
  if (!items.data || !query.data) return null;
  const goods = items.data.filter((i) => i.active);
  if (!goods.length || !active.length) return <NothingToMove goods={goods.length > 0} places={active.length > 0} />;
  return <MovementForm main={main?.id ?? ""} />;
}

/** Nothing to move yet: say what to make first. */
function NothingToMove({ goods, places }: { goods: boolean; places: boolean }) {
  const t = useT();
  const title = !goods && !places ? "need_both" : goods ? "need_warehouse" : "need_product";
  return (
    <Screen title={t("core.classic.goods.move_title")} description={<CompanyLine />} wide={false}>
      <EmptyState title={t(`core.classic.goods.${title}`)}>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {goods ? null : (
            <LinkButton to="/items/new" primary>
              {t("core.classic.goods.create")}
            </LinkButton>
          )}
          {places ? null : (
            <LinkButton to="/warehouses/new" primary>
              {t("core.classic.warehouse.create")}
            </LinkButton>
          )}
        </div>
      </EmptyState>
    </Screen>
  );
}

function MovementForm({ main }: { main: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const notesId = useId();
  const seesCost = useSeesCost();
  const goods = (useCoreQuery("core.item.list", {}).data ?? []).filter((i) => i.active);
  const { active } = useWarehouses();
  const save = useCoreMutation("core.stockcount.quick");
  const server = useFieldErrors(save.error);
  const [date, setDate] = useState<string>(workingDate());
  const [way, setWay] = useState<Way>("in");
  // the hint under the number changes once a kind has been picked
  const [picked, setPicked] = useState(false);
  const [item, setItem] = useState("");
  const [place, setPlace] = useState(main);
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [tried, setTried] = useState(false);
  const base = baseUnit();
  const chosen = goods.find((i) => i.id === item);
  const parsed = parseUserDecimal(qty);
  const whole = parsed !== null && /^[1-9]\d*(\.0+)?$/.test(parsed) ? decStr(parsed) : null;
  const badCost = cost.trim() ? amountError(cost, base, true) : null;
  const errors = {
    date: date ? null : t("core.validation.required"),
    item: item ? null : t("core.validation.required"),
    place: place ? null : t("core.validation.required"),
    qty: whole ? null : t(qty.trim() ? "core.validation.positive" : "core.validation.required"),
    cost: badCost ? t(badCost) : null,
  };
  const shown = (k: keyof typeof errors) => (tried ? errors[k] : null);
  const dateError = (tried ? errors.date : null) ?? server.date;
  const hint = !picked ? "qty_hint" : way === "adjust" ? "qty_hint_new" : "qty_hint_plus";

  const submit = () => {
    setTried(true);
    if (save.isPending || Object.values(errors).some(Boolean)) return;
    const n = whole as DecStr;
    const unitCost = seesCost && cost.trim() ? toMinor(cost, base) : null;
    save.mutate(
      {
        item_id: item,
        warehouse_id: place,
        ...(way === "adjust" ? { counted: n } : { change: way === "out" ? decStr(decNeg(n)) : n }),
        reason: note.trim(),
        date: isoDate(date),
        ...(unitCost ? { unit_cost_minor: unitCost } : {}),
      },
      {
        onSuccess: (made) => {
          toast.add({ title: t("core.classic.goods.move_saved"), type: "success" });
          void navigate(made.id ? { to: "/movements/$id", params: { id: made.id } } : { to: "/movements" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormPage
      title={t("core.classic.goods.move_title")}
      submitLabel={t("core.classic.goods.save_move")}
      cancelTo="/movements"
      pending={save.isPending}
      onSubmit={submit}
      testId="move-form"
    >
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the date box is the control */}
      <label className="flex flex-col gap-1.5 text-small font-medium">
        {`${t("core.classic.date")} *`}
        <DateBox value={date} onChange={setDate} />
        {dateError ? <span className="text-caption text-destructive">{dateError}</span> : null}
      </label>
      <SelectField
        label={t("core.classic.goods.move_kind")}
        value={way}
        onChange={(v) => {
          setWay(v as Way);
          setPicked(true);
        }}
        required
        options={[
          { value: "in", label: t("core.classic.goods.kind_in") },
          { value: "out", label: t("core.classic.goods.kind_out") },
          { value: "adjust", label: t("core.classic.goods.kind_adjust") },
        ]}
      />
      <div className="flex flex-col items-start gap-1">
        <SelectField
          className="w-full"
          label={t("core.classic.product")}
          value={item}
          onChange={setItem}
          required
          searchable
          placeholder={t("core.classic.goods.pick_product")}
          error={shown("item") ?? server.item_id}
          options={goods.map((i) => ({ value: i.id, label: `${i.code} - ${i.name}` }))}
        />
        <Button type="button" variant="link" size="sm" onClick={() => setAdding(true)}>
          {`+ ${t("core.classic.goods.quick_title")}`}
        </Button>
      </div>
      <SelectField
        label={t("core.classic.goods.warehouse")}
        value={place}
        onChange={setPlace}
        required
        placeholder={t("core.classic.goods.pick_warehouse")}
        error={shown("place") ?? server.warehouse_id}
        options={active.map((w) => ({ value: w.id, label: `${w.code} - ${w.name}` }))}
      />
      <TextField
        label={t("core.classic.goods.amount")}
        value={qty}
        onChange={setQty}
        required
        inputMode="numeric"
        entry="number"
        dir="ltr"
        noExample
        hint={t(`core.classic.goods.${hint}`)}
        error={shown("qty") ?? server.change ?? server.counted}
      />
      {seesCost ? (
        <TextField
          label={
            !chosen || chosen.price.unit === base
              ? t("core.classic.goods.unit_cost")
              : t("core.classic.goods.unit_cost_base")
          }
          value={cost}
          onChange={setCost}
          inputMode="decimal"
          entry="money"
          dir="ltr"
          noExample
          error={shown("cost") ?? server.unit_cost_minor}
        />
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={notesId} className="text-small font-medium">
          {t("core.classic.note")}
        </label>
        <Textarea id={notesId} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <QuickItemDialog open={adding} onOpenChange={setAdding} onCreated={(made) => setItem(made.id)} />
    </FormPage>
  );
}

export function ClassicMovement() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const unitName = useUnitName();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const found = useCoreQuery("core.stock.move_get", { id });
  const goods = useCoreQuery("core.item.list", {}).data ?? [];
  const m = found.data;
  const item = goods.find((i) => i.id === m?.item_id);
  if (!m) return <Missing query={found} back="/movements" />;
  return (
    <Screen
      title={t("core.classic.goods.move_name", { number: m.doc_no })}
      description={fmt.date(m.date)}
      actions={<LinkButton to="/movements">{t("core.classic.back")}</LinkButton>}
      wide={false}
      testId="classic-movement"
    >
      <Panel>
        <Facts
          items={[
            { label: t("core.classic.goods.move_number"), value: <bdi dir="ltr">{m.doc_no}</bdi> },
            { label: t("core.classic.date"), value: fmt.date(m.date) },
            { label: t("core.classic.goods.kind"), value: <KindName kind={m.kind} /> },
            { label: t("core.classic.product"), value: `${m.item_code} - ${m.item_name}` },
            { label: t("core.classic.goods.warehouse"), value: warehouseName({ name: m.warehouse_name }, t) },
            { label: t("core.classic.goods.amount"), value: `${fmt.number(moved(m))} ${item ? unitName(item) : ""}` },
            ...(m.unit_cost
              ? [{ label: t("core.classic.goods.unit_cost_short"), value: money.full(m.unit_cost) }]
              : []),
            ...(m.user ? [{ label: t("core.classic.goods.by_user"), value: m.user }] : []),
            ...(m.invoice_id
              ? [
                  {
                    label: t("core.classic.goods.linked_invoice"),
                    value: <InvoiceLink row={m} number={m.invoice_number} />,
                  },
                ]
              : []),
            ...(m.note ? [{ label: t("core.classic.note"), value: m.note }] : []),
          ]}
        />
      </Panel>
    </Screen>
  );
}
