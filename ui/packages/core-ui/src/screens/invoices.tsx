import {
  decCmp,
  decIsZero,
  decMul,
  decSub,
  decSum,
  decStr,
  intStr,
  type InvoiceSummary,
  isoDate,
  type Money,
  parseUserDecimal,
} from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NativeSelect,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  useToast,
} from "@sarbast/ui-kit";
import { useDraftClose, useDraftState, useDraftTitle } from "@sarbast/sdk";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Ban, HandCoins, Plus, Printer, Trash2, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import {
  addDaysIso,
  docStatusTone,
  payStatusTone,
  todayIso,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useFieldErrors,
  useMoney,
} from "../lib";
import { Facts, Panel, Screen, SelectField, TextField, toMinor, usePartyOptions } from "../ui";

type Kind = "sale" | "purchase";
const base = { sale: "/sales", purchase: "/purchases" } as const;

function iqd(minor: string): Money {
  return { unit: "IQD", minor: intStr(minor) };
}

/** Sales or purchase invoices with search, filters, sort and paging. */
function InvoiceList({ kind }: { kind: Kind }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const list = useCoreQuery("core.invoice.list", { kind });
  const { from } = useSearch({ strict: false }) as { from?: string };
  const rows = (list.data ?? []).filter((r) => !from || r.date >= from);

  const columns: DataColumn<InvoiceSummary>[] = [
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => (
        <bdi dir="ltr" className="font-medium">
          {r.number}
        </bdi>
      ),
      sortValue: (r) => r.number,
    },
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "party",
      header: t(kind === "sale" ? "core.invoice.customer" : "core.invoice.supplier"),
      cell: (r) => r.party_name,
      sortValue: (r) => r.party_name,
    },
    {
      id: "due",
      header: t("core.invoice.due_date"),
      cell: (r) => fmt.date(r.due_date),
      sortValue: (r) => r.due_date,
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "total",
      header: t("core.invoice.total"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.total)} className="font-medium" />,
      sortValue: (r) => money.key(r.total),
    },
    {
      id: "balance",
      header: t("core.invoice.balance"),
      align: "end",
      hideable: true,
      cell: (r) => {
        const due = iqd(decSub(r.total.minor, r.paid.minor));
        return <Amount value={money.amount(due)} tone={decIsZero(due.minor) ? "neutral" : "debit"} />;
      },
      sortValue: (r) => money.key(r.total) - money.key(r.paid),
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>,
      sortValue: (r) => r.status,
    },
    {
      id: "pay",
      header: t("core.invoice.pay_status"),
      cell: (r) => <StatusChip tone={payStatusTone[r.pay_status]}>{t(`core.pay_status.${r.pay_status}`)}</StatusChip>,
      sortValue: (r) => r.pay_status,
      hideable: true,
    },
  ];

  return (
    <Screen
      title={t(kind === "sale" ? "core.invoice.sales_title" : "core.invoice.purchases_title")}
      description={t(kind === "sale" ? "core.invoice.sales_description" : "core.invoice.purchases_description")}
      actions={
        <Button render={<Link to={`${base[kind]}/new`} />} data-testid="invoice-new">
          <Plus aria-hidden />
          {t(kind === "sale" ? "core.action.new_sale" : "core.action.new_purchase")}
        </Button>
      }
    >
      {from ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => navigate({ to: kind === "sale" ? "/sales" : "/purchases", search: {}, replace: true })}
        >
          {t("core.common.since", { date: fmt.date(from) })}
          <X aria-hidden />
        </Button>
      ) : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        <DataTable
          testId="invoice-table"
          caption={t(kind === "sale" ? "core.invoice.sales_title" : "core.invoice.purchases_title")}
          columns={columns}
          rows={rows}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.party_name}`}
          filters={[
            {
              id: "status",
              label: t("core.invoice.status"),
              value: (r) => r.status,
              options: (["draft", "posted", "void"] as const).map((s) => ({ value: s, label: t(`core.status.${s}`) })),
            },
            {
              id: "pay",
              label: t("core.invoice.pay_status"),
              value: (r) => r.pay_status,
              options: (["unpaid", "partial", "paid"] as const).map((s) => ({
                value: s,
                label: t(`core.pay_status.${s}`),
              })),
            },
          ]}
          initialSort={{ id: "date", desc: true }}
          onRowClick={(r) => navigate({ to: `${base[kind]}/${r.id}` })}
          emptyText={t("core.invoice.empty")}
        />
      </QueryState>
    </Screen>
  );
}

export const SalesListScreen = () => <InvoiceList kind="sale" />;
export const PurchasesListScreen = () => <InvoiceList kind="purchase" />;

interface DraftLine {
  key: number;
  item_id: string;
  qty: string;
  price: string;
  discount: string;
}

function lineTotal(l: DraftLine): string {
  const qty = parseUserDecimal(l.qty);
  const price = toMinor(l.price, "IQD");
  const discount = toMinor(l.discount || "0", "IQD") ?? "0";
  if (qty === null || price === null) return "0";
  return decSub(decMul(qty, price, 0), discount);
}

/** New sale or purchase: contact, dates, editable lines with live totals, save as draft or post. */
function InvoiceForm({ kind }: { kind: Kind }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const items = useCoreQuery("core.item.list", {});
  const partyOptions = usePartyOptions(kind === "sale" ? "customer" : "supplier");
  const save = useCoreMutation("core.invoice.save");
  const serverErrors = useFieldErrors(save.error);
  const notesId = useId();

  const closeDraft = useDraftClose();
  const [partyId, setPartyId] = useDraftState("party", "");
  const [date, setDate] = useDraftState<string>("date", () => todayIso());
  const [due, setDue] = useDraftState<string>("due", () => addDaysIso(todayIso(), 30));
  const [notes, setNotes] = useDraftState("notes", "");
  const [lines, setLines] = useDraftState<DraftLine[]>("lines", [
    { key: 1, item_id: "", qty: "1", price: "", discount: "" },
  ]);
  const [tried, setTried] = useState(false);

  const itemMap = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  const totals = useMemo(() => {
    const gross = decSum(
      lines.map((l) => {
        const q = parseUserDecimal(l.qty);
        const p = toMinor(l.price, "IQD");
        return q === null || p === null ? "0" : decMul(q, p, 0);
      }),
    );
    const discount = decSum(lines.map((l) => toMinor(l.discount || "0", "IQD") ?? "0"));
    return { gross, discount, total: decSub(gross, discount) };
  }, [lines]);

  const setLine = (key: number, patch: Partial<DraftLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickItem = (key: number, id: string) => {
    const item = itemMap.get(id);
    const price = item ? (kind === "sale" ? item.price : item.cost) : null;
    setLine(key, { item_id: id, price: price ? price.minor : "" });
  };

  const lineErrors = (l: DraftLine, n: number) => ({
    item:
      (tried && !l.item_id ? t("core.error.invoice.line.item_required") : null) ??
      serverErrors[`lines.${n}.item_id`] ??
      null,
    qty:
      (tried && (parseUserDecimal(l.qty) === null || decCmp(parseUserDecimal(l.qty) ?? "0", "0") <= 0)
        ? t("core.error.invoice.line.qty_positive")
        : null) ??
      serverErrors[`lines.${n}.qty`] ??
      null,
    price: tried && toMinor(l.price, "IQD") === null ? t("core.validation.number") : null,
  });
  const partyError = (tried && !partyId ? t("core.error.party.required") : null) ?? serverErrors.party_id ?? null;
  const valid =
    !!partyId &&
    lines.length > 0 &&
    lines.every((l, n) => {
      const e = lineErrors(l, n);
      return (
        l.item_id && parseUserDecimal(l.qty) !== null && decCmp(parseUserDecimal(l.qty) ?? "0", "0") > 0 && !e.price
      );
    });

  const submit = (post: boolean) => {
    setTried(true);
    if (!valid) {
      toast.add({ title: t("core.validation.fix_errors"), type: "error" });
      return;
    }
    save.mutate(
      {
        kind,
        party_id: partyId,
        date: isoDate(date),
        due_date: isoDate(due || date),
        notes,
        post,
        lines: lines.map((l) => ({
          item_id: l.item_id,
          qty: decStr(parseUserDecimal(l.qty) ?? "0"),
          unit_price_minor: toMinor(l.price, "IQD") ?? intStr("0"),
          discount_minor: toMinor(l.discount || "0", "IQD") ?? intStr("0"),
        })),
      },
      {
        onSuccess: (done) => {
          toast.add({
            title: t(post ? "core.invoice.posted_toast" : "core.invoice.saved_toast", { number: done.number }),
            type: "success",
          });
          closeDraft();
          navigate({ to: `${base[kind]}/${done.id}` });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const itemOptions = (items.data ?? [])
    .filter((i) => i.active)
    .map((i) => ({ value: i.id, label: `${i.name} · ${i.code}` }));

  return (
    <Screen
      title={t(kind === "sale" ? "core.invoice.new_sale" : "core.invoice.new_purchase")}
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => submit(false)}
            disabled={save.isPending}
            data-testid="invoice-save-draft"
          >
            {t("core.invoice.save_draft")}
          </Button>
          <Button onClick={() => submit(true)} disabled={save.isPending} data-testid="invoice-post">
            {t("core.invoice.post")}
          </Button>
        </>
      }
    >
      <Panel>
        <div className="grid gap-4 md:grid-cols-3">
          <SelectField
            label={t(kind === "sale" ? "core.invoice.customer" : "core.invoice.supplier")}
            value={partyId}
            onChange={setPartyId}
            options={partyOptions}
            placeholder={t("core.common.choose")}
            required
            error={partyError}
            testId="invoice-party"
          />
          <TextField label={t("core.invoice.date")} type="date" value={date} onChange={setDate} required />
          <TextField label={t("core.invoice.due_date")} type="date" value={due} onChange={setDue} />
        </div>
      </Panel>

      <Panel
        title={t("core.invoice.lines")}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { key: Math.max(0, ...ls.map((l) => l.key)) + 1, item_id: "", qty: "1", price: "", discount: "" },
              ])
            }
            data-testid="invoice-add-line"
          >
            <Plus aria-hidden />
            {t("core.invoice.add_line")}
          </Button>
        }
      >
        <div className="overflow-x-auto">
          <Table className="min-w-[44rem]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[40%]">{t("core.invoice.item")}</TableHead>
                <TableHead>{t("core.invoice.qty")}</TableHead>
                <TableHead>{t("core.invoice.unit_price")}</TableHead>
                <TableHead>{t("core.invoice.discount")}</TableHead>
                <TableHead className="text-end">{t("core.invoice.line_total")}</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">{t("core.common.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l, n) => {
                const e = lineErrors(l, n);
                const unit = itemMap.get(l.item_id)?.unit;
                return (
                  <TableRow key={l.key} className="align-top">
                    <TableCell>
                      <NativeSelect
                        aria-label={t("core.invoice.item")}
                        aria-invalid={e.item ? true : undefined}
                        value={l.item_id}
                        onChange={(ev) => pickItem(l.key, ev.target.value)}
                        data-testid={`line-item-${n}`}
                      >
                        <option value="">{t("core.common.choose")}</option>
                        {itemOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </NativeSelect>
                      {e.item ? (
                        <p role="alert" className="mt-1 text-caption text-destructive">
                          {e.item}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <Input
                          aria-label={t("core.invoice.qty")}
                          aria-invalid={e.qty ? true : undefined}
                          inputMode="decimal"
                          dir="ltr"
                          className="w-20 text-end"
                          value={l.qty}
                          onChange={(ev) => setLine(l.key, { qty: ev.target.value })}
                          data-testid={`line-qty-${n}`}
                        />
                        {unit ? (
                          <span className="text-caption text-muted-foreground">{t(`core.unit.${unit}`)}</span>
                        ) : null}
                      </div>
                      {e.qty ? (
                        <p role="alert" className="mt-1 text-caption text-destructive">
                          {e.qty}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Input
                        aria-label={t("core.invoice.unit_price")}
                        aria-invalid={e.price ? true : undefined}
                        inputMode="decimal"
                        dir="ltr"
                        className="w-32 text-end"
                        value={l.price}
                        onChange={(ev) => setLine(l.key, { price: ev.target.value })}
                      />
                      {e.price ? (
                        <p role="alert" className="mt-1 text-caption text-destructive">
                          {e.price}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Input
                        aria-label={t("core.invoice.discount")}
                        inputMode="decimal"
                        dir="ltr"
                        className="w-28 text-end"
                        value={l.discount}
                        onChange={(ev) => setLine(l.key, { discount: ev.target.value })}
                      />
                    </TableCell>
                    <TableCell className="pt-3.5 text-end">
                      <Amount value={money.amount(iqd(lineTotal(l)))} className="font-medium" />
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("core.invoice.remove_line")}
                        title={t("core.invoice.remove_line")}
                        disabled={lines.length === 1}
                        onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {serverErrors.lines ? (
          <p role="alert" className="text-small text-destructive">
            {serverErrors.lines}
          </p>
        ) : null}
      </Panel>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel>
          <label htmlFor={notesId} className="text-small font-medium">
            {t("core.invoice.notes")}
          </label>
          <Textarea id={notesId} dir="auto" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </Panel>
        <Panel>
          <dl className="flex flex-col gap-2 text-small" data-testid="invoice-totals">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{t("core.invoice.subtotal")}</dt>
              <dd>
                <Amount value={money.amount(iqd(totals.gross))} />
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{t("core.invoice.discount")}</dt>
              <dd>
                <Amount value={money.amount(iqd(totals.discount))} />
              </dd>
            </div>
            <div className="flex justify-between gap-4 border-t pt-2 text-body font-semibold">
              <dt>{t("core.invoice.total")}</dt>
              <dd data-testid="invoice-total">
                <Amount value={money.amount(iqd(totals.total))} unit={fmt.currency("IQD")} />
              </dd>
            </div>
          </dl>
        </Panel>
      </div>
    </Screen>
  );
}

export const SaleNewScreen = () => <InvoiceForm kind="sale" />;
export const PurchaseNewScreen = () => <InvoiceForm kind="purchase" />;

/** One invoice: header facts, lines, totals, payments; print, receive and void. */
function InvoiceView({ kind }: { kind: Kind }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const locale = useLocale();
  const errorText = useErrorText();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const inv = useCoreQuery("core.invoice.get", { id });
  useDraftTitle(inv.data?.number);
  const voidIt = useCoreMutation("core.invoice.void");
  const [confirm, setConfirm] = useState(false);
  const d = inv.data;
  const due: Money | null = d ? iqd(decSub(d.total.minor, d.paid.minor)) : null;

  return (
    <Screen
      title={
        d
          ? t(kind === "sale" ? "core.invoice.sale_title" : "core.invoice.purchase_title", { number: d.number })
          : t("core.common.loading")
      }
      leading={
        d ? (
          <span className="flex gap-2">
            <StatusChip tone={docStatusTone[d.status]}>{t(`core.status.${d.status}`)}</StatusChip>
            <StatusChip tone={payStatusTone[d.pay_status]}>{t(`core.pay_status.${d.pay_status}`)}</StatusChip>
          </span>
        ) : null
      }
      actions={
        d ? (
          <>
            <Button variant="outline" render={<Link to="/print/$id" params={{ id: d.id }} />}>
              <Printer aria-hidden />
              {t("core.invoice.print")}
            </Button>
            {d.status === "posted" && due && !decIsZero(due.minor) ? (
              <Button
                variant="outline"
                render={
                  <Link
                    to="/money"
                    search={{
                      new: kind === "sale" ? "receipt" : "payment",
                      party: d.party_id,
                      invoice: d.id,
                      amount: due.minor,
                    }}
                  />
                }
              >
                <HandCoins aria-hidden />
                {t(kind === "sale" ? "core.action.receive" : "core.action.pay")}
              </Button>
            ) : null}
            {d.status !== "void" ? (
              <Button variant="destructive" onClick={() => setConfirm(true)} data-testid="invoice-void">
                <Ban aria-hidden />
                {t("core.invoice.void")}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      <QueryState
        pending={inv.isPending}
        error={inv.error ? errorText(inv.error) : null}
        onRetry={() => inv.refetch()}
        rows={6}
      >
        {d && due ? (
          <>
            <Panel>
              <Facts
                items={[
                  {
                    label: t(kind === "sale" ? "core.invoice.customer" : "core.invoice.supplier"),
                    value: (
                      <Link
                        to="/contacts/$id"
                        params={{ id: d.party_id }}
                        className="text-brand-text underline-offset-4 hover:underline"
                      >
                        {d.party_name}
                      </Link>
                    ),
                  },
                  { label: t("core.invoice.date"), value: fmt.date(d.date) },
                  { label: t("core.invoice.due_date"), value: fmt.date(d.due_date) },
                  {
                    label: t("core.invoice.balance"),
                    value: (
                      <Amount
                        value={money.amount(due)}
                        unit={fmt.currency(due.unit)}
                        tone={decIsZero(due.minor) ? "neutral" : "debit"}
                      />
                    ),
                  },
                ]}
              />
            </Panel>
            <Panel title={t("core.invoice.lines")}>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("core.invoice.item")}</TableHead>
                      <TableHead className="text-end">{t("core.invoice.qty")}</TableHead>
                      <TableHead className="text-end">{t("core.invoice.unit_price")}</TableHead>
                      <TableHead className="text-end">{t("core.invoice.discount")}</TableHead>
                      <TableHead className="text-end">{t("core.invoice.line_total")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.lines.map((l, n) => (
                      <TableRow key={`${l.item_id}-${n}`}>
                        <TableCell className="font-medium">{l.item_name}</TableCell>
                        <TableCell className="text-end">
                          <Amount value={fmt.number(l.qty)} />{" "}
                          <span className="text-caption text-muted-foreground">{t(`core.unit.${l.unit}`)}</span>
                        </TableCell>
                        <TableCell className="text-end">
                          <Amount value={money.amount(l.unit_price)} />
                        </TableCell>
                        <TableCell className="text-end">
                          <Amount value={money.amount(l.discount)} />
                        </TableCell>
                        <TableCell className="text-end">
                          <Amount value={money.amount(l.total)} className="font-medium" />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={4}>{t("core.invoice.subtotal")}</TableCell>
                      <TableCell className="text-end">
                        <Amount value={money.amount(d.subtotal)} />
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell colSpan={4}>{t("core.invoice.discount")}</TableCell>
                      <TableCell className="text-end">
                        <Amount value={money.amount(d.discount)} />
                      </TableCell>
                    </TableRow>
                    {!decIsZero(d.tax.minor) ? (
                      <TableRow>
                        <TableCell colSpan={4}>{t("core.invoice.tax")}</TableCell>
                        <TableCell className="text-end">
                          <Amount value={money.amount(d.tax)} />
                        </TableCell>
                      </TableRow>
                    ) : null}
                    <TableRow className="text-body font-semibold">
                      <TableCell colSpan={4}>{t("core.invoice.total")}</TableCell>
                      <TableCell className="text-end">
                        <Amount value={money.amount(d.total)} unit={fmt.currency(d.total.unit)} />
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            </Panel>
            <div className="grid gap-4 md:grid-cols-2">
              <Panel title={t("core.invoice.payments")}>
                {d.payments.length === 0 ? (
                  <p className="text-small text-muted-foreground">{t("core.invoice.no_payments")}</p>
                ) : (
                  <ul className="flex flex-col divide-y text-small">
                    {d.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                        <span>
                          <bdi dir="ltr">{p.number}</bdi> · {fmt.date(p.date)} · {t(`core.method.${p.method}`)}
                        </span>
                        <Amount value={money.amount(p.amount)} tone="profit" />
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex justify-between border-t pt-2 text-small font-medium">
                  <span>{t("core.invoice.paid")}</span>
                  <Amount value={money.amount(d.paid)} />
                </div>
              </Panel>
              <Panel title={t("core.invoice.notes")}>
                <p className="text-small whitespace-pre-wrap text-muted-foreground">
                  {d.notes || t("core.common.none")}
                </p>
              </Panel>
            </div>
          </>
        ) : null}
      </QueryState>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("core.invoice.void_title")}</DialogTitle>
            <DialogDescription>{t("core.invoice.void_body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>{t("core.common.cancel")}</DialogClose>
            <Button
              variant="destructive"
              disabled={voidIt.isPending}
              data-testid="invoice-void-confirm"
              onClick={() =>
                voidIt.mutate(
                  { id },
                  {
                    onSuccess: () => {
                      setConfirm(false);
                      toast.add({ title: t("core.invoice.voided_toast"), type: "success" });
                    },
                    onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                  },
                )
              }
            >
              {t("core.invoice.void")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Screen>
  );
}

export const SaleViewScreen = () => <InvoiceView kind="sale" />;
export const PurchaseViewScreen = () => <InvoiceView kind="purchase" />;
