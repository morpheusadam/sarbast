import { AttachmentsPanel } from "../attachments/attachments-panel";
import { toBaseAmount } from "../slip/apply";
import { decIsZero, decSub, type InvoiceKind, type InvoiceSummary, type Money } from "@sarbast/client-core";
import { baseUnit, dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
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
  Kbd,
  KEYS,
  matchKey,
  PhotoField,
  QueryState,
  StatusChip,
  SuggestInput,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from "@sarbast/ui-kit";
import { useDraftTitle } from "@sarbast/sdk";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import {
  Ban,
  Camera,
  Copy,
  FileCheck,
  FilePen,
  HandCoins,
  Plus,
  PackageCheck,
  PenLine,
  Printer,
  Send,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  docStatusTone,
  iqdOf,
  payStatusTone,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useMoney,
  workingDate,
} from "../lib";
import { Facts, Panel, ReasonDialog, Screen } from "../ui";
import { InvoiceForm } from "./invoice-entry";
import { PrintSheet } from "./print";
import { ReturnDialog } from "./return-dialog";
import { useShop, warehouseName } from "../shop";
import { PortalLinkButton } from "./portal-link";
import { ShopInvoiceEdit, ShopInvoiceNew } from "./shop-invoice";
import { ShopChequeActions, ShopFinalize, ShopMoves, ShopProfit, ShopShare } from "./shop-invoice-view";
import { ShopInvoiceList } from "./shop-invoices";
import { useSeesCost } from "./staff";

type Kind = "sale" | "purchase";
const base = { sale: "/sales", purchase: "/purchases" } as const;

/** Sales or purchase invoices with search, filters, sort and paging. */
function InvoiceList({ kind }: { kind: Kind }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const [returns, setReturns] = useState(false);
  const listKind: InvoiceKind = returns ? `${kind}_return` : kind;
  const list = useCoreQuery("core.invoice.list", { kind: listKind });
  const einvoice = useCoreQuery("core.einvoice.settings", {});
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
        const due = iqdOf(decSub(r.total.minor, r.paid.minor));
        return <Amount value={money.amount(due)} tone={decIsZero(due.minor) ? "neutral" : "debit"} />;
      },
      sortValue: (r) => money.key(r.total) - money.key(r.paid),
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => (
        <span className="flex flex-wrap gap-1">
          <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>
          {r.delivery_pending && r.status !== "void" ? (
            <StatusChip tone="warning">{t("core.invoice.delivery_pending")}</StatusChip>
          ) : null}
        </span>
      ),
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
      title={t(
        returns
          ? kind === "sale"
            ? "core.invoice.sales_returns_title"
            : "core.invoice.purchases_returns_title"
          : kind === "sale"
            ? "core.invoice.sales_title"
            : "core.invoice.purchases_title",
      )}
      description={t(kind === "sale" ? "core.invoice.sales_description" : "core.invoice.purchases_description")}
      actions={
        <>
          {kind === "sale" && einvoice.data?.available ? (
            <Button variant="outline" render={<Link to="/tax-portal" />} data-testid="tax-portal-open">
              {t("core.einvoice.title")}
            </Button>
          ) : null}
          <Button
            variant={returns ? "secondary" : "outline"}
            aria-pressed={returns}
            onClick={() => setReturns(!returns)}
            data-testid="invoice-returns-toggle"
          >
            <Undo2 aria-hidden />
            {t("core.invoice.returns")}
          </Button>
          <Button render={<Link to={`${base[kind]}/new`} />} data-testid="invoice-new">
            <Plus aria-hidden />
            {t(kind === "sale" ? "core.action.new_sale" : "core.action.new_purchase")}
          </Button>
        </>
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
          viewKey="invoices"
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
            {
              id: "delivery",
              label: t("core.invoice.delivery"),
              value: (r) => (r.delivery_pending ? "pending" : "done"),
              options: [
                { value: "pending", label: t("core.invoice.delivery_pending") },
                { value: "done", label: t("core.invoice.delivery_done") },
              ],
            },
          ]}
          initialSort={{ id: "date", desc: true }}
          onRowClick={(r) => navigate({ to: `${base[kind]}/${r.id}` })}
          rowMenu={(r) => [
            { label: t("core.common.open"), onRun: () => navigate({ to: `${base[kind]}/${r.id}` }) },
            { label: t("core.common.copy_number"), onRun: () => void navigator.clipboard?.writeText(r.number) },
          ]}
          emptyText={t("core.invoice.empty")}
        />
      </QueryState>
    </Screen>
  );
}

// the shop edition has its own list and form; the other editions keep theirs
const ListOf = ({ kind }: { kind: Kind }) =>
  useShop() ? <ShopInvoiceList kind={kind} /> : <InvoiceList kind={kind} />;
const NewOf = ({ kind }: { kind: Kind }) => (useShop() ? <ShopInvoiceNew kind={kind} /> : <InvoiceForm kind={kind} />);

export const SalesListScreen = () => <ListOf kind="sale" />;
export const PurchasesListScreen = () => <ListOf kind="purchase" />;

export const SaleNewScreen = () => <NewOf kind="sale" />;
export const PurchaseNewScreen = () => <NewOf kind="purchase" />;

export const SaleEditScreen = () => <ShopInvoiceEdit kind="sale" />;
export const PurchaseEditScreen = () => <ShopInvoiceEdit kind="purchase" />;

const moadianTone = {
  accepted: "posted",
  rejected: "warning",
  queued: "warning",
  sent: "neutral",
  cancelled: "neutral",
} as const;

/** Iran tax portal: latest submission status of a posted sale plus the send / retry action. */
function MoadianAction({ invoiceId }: { invoiceId: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.einvoice.list", {});
  const send = useCoreMutation("core.einvoice.send");
  const retry = useCoreMutation("core.einvoice.retry");
  const correct = useCoreMutation("core.einvoice.correct");
  const last = (list.data?.rows ?? []).find((r) => r.invoice_id === invoiceId);
  const failed = last?.status === "rejected" || (last?.status === "sent" && !last.reference);
  const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const label = (r: NonNullable<typeof last>) =>
    r.kind === "original"
      ? t(`core.einvoice.status.${r.status}`)
      : `${t(`core.einvoice.kind.${r.kind}`)}: ${t(`core.einvoice.status.${r.status}`)}`;
  if (last && !failed && last.status !== "queued") {
    // an accepted original or correction can be corrected, cancelled or returned
    const open = last.status === "accepted" && (last.kind === "original" || last.kind === "correction");
    return (
      <>
        <span data-testid="moadian-status">
          <StatusChip tone={moadianTone[last.status]}>{label(last)}</StatusChip>
        </span>
        {open
          ? /* eslint-disable i18next/no-literal-string -- test ids and message keys */
            (
              [
                [2, "correct"],
                [3, "cancel"],
                [4, "return"],
              ] as const
            ).map(([ins, key]) => (
              /* eslint-enable i18next/no-literal-string */
              <Button
                key={key}
                variant="outline"
                disabled={correct.isPending}
                data-testid={`moadian-${key}`}
                onClick={() => correct.mutate({ id: last.id, ins }, { onError })}
              >
                {t(`core.einvoice.${key}`)}
              </Button>
            ))
          : null}
      </>
    );
  }
  return (
    <>
      {last ? (
        <span data-testid="moadian-status">
          <StatusChip tone={moadianTone[last.status]}>{label(last)}</StatusChip>
        </span>
      ) : null}
      <Button
        variant="outline"
        disabled={send.isPending || retry.isPending}
        data-testid="moadian-send"
        onClick={() =>
          failed && last
            ? retry.mutate({ id: last.id }, { onError })
            : send.mutate({ invoice_id: invoiceId }, { onError })
        }
      >
        <Send aria-hidden />
        {t(failed ? "core.einvoice.retry" : "core.einvoice.send")}
      </Button>
    </>
  );
}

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
  const convert = useCoreMutation("core.invoice.convert");
  const deliver = useCoreMutation("core.invoice.deliver");
  const navigate = useNavigate();
  const [returning, setReturning] = useState(false);
  const [reverting, setReverting] = useState(false);
  // the document list's row menu opens a document with a command
  const { do: act } = useSearch({ strict: false }) as { do?: string };
  const [confirm, setConfirm] = useState(act === "void");
  const [preview, setPreview] = useState(act === "print");
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const d = inv.data;
  const shop = useShop();
  // a seller posts and reads; taking a posted invoice back (void, edit, proforma) is not theirs
  const mayUndo = useSeesCost();
  const einvoice = useCoreQuery("core.einvoice.settings", {}, mayUndo);
  const voidPayment = useCoreMutation("core.payment.void");
  const [takeBack, setTakeBack] = useState<{ id: string; number: string } | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  // in the shop a sale that is not final yet is a quotation: it touched neither the books nor the shelves
  const quote = shop && d?.status === "draft" && d.kind === "sale";
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // with the preview already open, Ctrl+P is the browser's own print
      if (preview || !matchKey(event, "print")) return;
      event.preventDefault();
      setPreview(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview]);
  const due: Money | null = d ? iqdOf(decSub(d.total.minor, d.paid.minor)) : null;
  // one list for the table foot and, on a phone, the rows under the table
  const sum = (label: string, value: Money, strong = false) => ({
    label,
    strong,
    value: <Amount value={money.amount(value)} unit={strong ? fmt.currency(value.unit) : undefined} />,
  });
  const totals = d
    ? [
        sum(t("core.invoice.subtotal"), d.subtotal),
        sum(t("core.invoice.discount"), d.discount),
        ...(decIsZero(d.tax.minor) ? [] : [sum(t("core.invoice.tax"), d.tax)]),
        ...(d.extra && !d.extra.account_id ? [sum(t("core.shop.extra_amount"), iqdOf(d.extra.base_minor))] : []),
        sum(t("core.invoice.total"), d.total, true),
      ]
    : [];
  const priceColumns = shop ? "max-md:hidden" : "";
  const isReturn = d?.kind.endsWith("_return") ?? false;
  const canReturn = d?.status === "posted" && !isReturn && (d.returnable?.length ?? 0) > 0;
  const canRevert = d?.status === "posted" && !isReturn && decIsZero(d.paid.minor) && (d.returns?.length ?? 0) === 0;
  const runConvert = (overLimitOk?: boolean) =>
    convert.mutate(
      { id, over_limit_ok: overLimitOk },
      {
        onSuccess: (done) => {
          setReverting(false);
          toast.add({
            title: t(done.id === id ? "core.invoice.posted_toast" : "core.invoice.proforma_toast", {
              number: done.number,
            }),
            type: "success",
          });
          if (done.id !== id) navigate({ to: `${base[kind]}/${done.id}` });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  return (
    <Screen
      title={
        d
          ? quote
            ? `${t("core.shop.quotation")} ${d.number}`
            : t(
                isReturn
                  ? kind === "sale"
                    ? "core.invoice.sale_return_title"
                    : "core.invoice.purchase_return_title"
                  : kind === "sale"
                    ? "core.invoice.sale_title"
                    : "core.invoice.purchase_title",
                { number: d.number },
              )
          : t("core.common.loading")
      }
      leading={
        d ? (
          <span className="flex gap-2">
            <StatusChip tone={docStatusTone[d.status]}>
              {quote ? t("core.shop.quotation") : t(`core.status.${d.status}`)}
            </StatusChip>
            {isReturn || quote ? null : (
              <StatusChip tone={payStatusTone[d.pay_status]}>{t(`core.pay_status.${d.pay_status}`)}</StatusChip>
            )}
            {d.delivery_pending && d.status !== "void" ? (
              <StatusChip tone="warning">{t("core.invoice.delivery_pending")}</StatusChip>
            ) : null}
            {shop && d.edits ? <StatusChip tone="neutral">{t("core.shop.edited")}</StatusChip> : null}
          </span>
        ) : null
      }
      actions={
        d ? (
          <>
            <Button variant="outline" onClick={() => setPreview(true)}>
              <Printer aria-hidden />
              {t("core.invoice.print")}
              <Kbd className="max-md:hidden">{KEYS.print.label}</Kbd>
            </Button>
            {kind === "sale" && d.party_id && d.status === "posted" ? <PortalLinkButton partyId={d.party_id} /> : null}
            {shop && !isReturn && d.status !== "void" && (mayUndo || d.status === "draft") ? (
              <Button variant="outline" render={<Link to={`${base[kind]}/${id}/edit`} />} data-testid="invoice-edit">
                <PenLine aria-hidden />
                {t("core.shop.edit")}
              </Button>
            ) : null}
            {shop && !isReturn ? (
              <Button
                variant="outline"
                render={<Link to={`${base[kind]}/new`} search={{ copy: id }} />}
                data-testid="invoice-copy"
              >
                <Copy aria-hidden />
                {t("core.shop.copy")}
              </Button>
            ) : null}
            {kind === "sale" && d.kind === "sale" && d.status === "posted" && einvoice.data?.available ? (
              <MoadianAction invoiceId={id} />
            ) : null}
            {d.status === "draft" ? (
              <Button
                variant="outline"
                disabled={convert.isPending}
                onClick={() => (shop ? setFinalizing(true) : runConvert())}
                data-testid="invoice-make-final"
              >
                <FileCheck aria-hidden />
                {t(quote ? "core.shop.turn_into_sale" : "core.invoice.make_final")}
              </Button>
            ) : null}
            {quote ? <ShopShare invoice={d} /> : null}
            {d.delivery_pending && d.status !== "void" ? (
              <Button
                variant="outline"
                disabled={deliver.isPending}
                data-testid="invoice-mark-delivered"
                onClick={() =>
                  deliver.mutate(
                    { id },
                    {
                      onSuccess: () => toast.add({ title: t("core.invoice.delivered_toast"), type: "success" }),
                      onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                    },
                  )
                }
              >
                <PackageCheck aria-hidden />
                {t("core.invoice.mark_delivered")}
              </Button>
            ) : null}
            {canRevert && mayUndo ? (
              <Button variant="outline" onClick={() => setReverting(true)} data-testid="invoice-to-proforma">
                <FilePen aria-hidden />
                {t("core.invoice.to_proforma")}
              </Button>
            ) : null}
            {canReturn ? (
              <Button variant="outline" onClick={() => setReturning(true)} data-testid="invoice-return">
                <Undo2 aria-hidden />
                {t("core.invoice.return")}
              </Button>
            ) : null}
            {d.status === "posted" && !isReturn && due && !decIsZero(due.minor) ? (
              <Button
                variant="outline"
                data-testid="invoice-settle"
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
            {mayUndo && d.status !== "void" ? (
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
                  ...(d.party_no
                    ? [{ label: t("core.invoice.party_no"), value: <bdi dir="ltr">{d.party_no}</bdi> }]
                    : []),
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
                  // a quotation is owed by nobody yet
                  ...(isReturn || quote
                    ? []
                    : [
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
                      ]),
                  ...(shop && d.warehouse_name
                    ? [
                        {
                          label: t("core.shop.warehouse"),
                          value: warehouseName({ name: d.warehouse_name }, t),
                        },
                      ]
                    : []),
                  ...(shop && d.owed_unit && d.doc_total
                    ? [
                        {
                          label: t("core.shop.owed_in", { unit: fmt.currency(d.owed_unit) }),
                          value: <bdi dir="ltr">{money.full(d.doc_total)}</bdi>,
                        },
                      ]
                    : []),
                  ...(shop && (d.replaces || d.replaced_by)
                    ? [
                        {
                          label: t("core.shop.versions"),
                          value: (
                            <span className="flex flex-wrap gap-3">
                              {(
                                [
                                  [d.replaces, "core.shop.version_before"],
                                  [d.replaced_by, "core.shop.version_after"],
                                ] as const
                              ).map(([to, label]) =>
                                to ? (
                                  <Link
                                    key={label}
                                    to={`${base[kind]}/${to}`}
                                    className="text-brand-text underline-offset-4 hover:underline"
                                  >
                                    {t(label)}
                                  </Link>
                                ) : null,
                              )}
                            </span>
                          ),
                        },
                      ]
                    : []),
                  ...(d.return_of
                    ? [
                        {
                          label: t("core.invoice.return_of"),
                          value: (
                            <Link
                              to={`${base[kind]}/${d.return_of.id}`}
                              className="text-brand-text underline-offset-4 hover:underline"
                              data-testid="invoice-return-of"
                            >
                              <bdi dir="ltr">{d.return_of.number}</bdi>
                            </Link>
                          ),
                        },
                      ]
                    : []),
                  ...(d.returns?.length
                    ? [
                        {
                          label: t("core.invoice.returns"),
                          value: (
                            <span className="flex flex-wrap gap-2" data-testid="invoice-return-links">
                              {d.returns.map((r) => (
                                <Link
                                  key={r.id}
                                  to={`${base[kind]}/${r.id}`}
                                  className="text-brand-text underline-offset-4 hover:underline"
                                >
                                  <bdi dir="ltr">{r.number}</bdi>
                                </Link>
                              ))}
                            </span>
                          ),
                        },
                      ]
                    : []),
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
                      <TableHead className={`text-end ${priceColumns}`}>{t("core.invoice.unit_price")}</TableHead>
                      <TableHead className={`text-end ${priceColumns}`}>{t("core.invoice.discount")}</TableHead>
                      <TableHead className="text-end">{t("core.invoice.line_total")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.lines.map((l, n) => (
                      <TableRow key={`${l.item_id}-${n}`}>
                        <TableCell className="font-medium">
                          {l.item_name}
                          {shop ? (
                            <span className="block text-caption font-normal text-muted-foreground md:hidden">
                              {t("core.invoice.unit_price")}: <Amount value={money.amount(l.unit_price)} />
                              {decIsZero(l.discount.minor) ? null : (
                                <>
                                  {" · "}
                                  {t("core.invoice.discount")}: <Amount value={money.amount(l.discount)} />
                                </>
                              )}
                            </span>
                          ) : null}
                          {l.seq === undefined ? null : (
                            <LinePhoto id={d.id} seq={l.seq} name={l.item_name} has={l.has_photo === true} />
                          )}
                          {l.seller_name ? (
                            <span className="block text-caption text-muted-foreground">
                              {t("core.invoice.seller")}: {l.seller_name}
                            </span>
                          ) : null}
                          {l.settle_date ? (
                            <span className="block text-caption text-muted-foreground">
                              {t("core.invoice.settle_date")}: {fmt.date(l.settle_date)}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-end">
                          <Amount value={fmt.number(l.qty)} />{" "}
                          <span className="text-caption text-muted-foreground">{t(`core.unit.${l.unit}`)}</span>
                        </TableCell>
                        <TableCell className={`text-end ${priceColumns}`}>
                          <Amount value={money.amount(l.unit_price)} />
                        </TableCell>
                        <TableCell className={`text-end ${priceColumns}`}>
                          <Amount value={money.amount(l.discount)} />
                        </TableCell>
                        <TableCell className="text-end">
                          <Amount value={money.amount(l.total)} className="font-medium" />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter className={shop ? "max-md:hidden" : undefined}>
                    {totals.map((r) => (
                      <TableRow key={r.label} className={r.strong ? "text-body font-semibold" : undefined}>
                        <TableCell colSpan={4}>{r.label}</TableCell>
                        <TableCell className="text-end">{r.value}</TableCell>
                      </TableRow>
                    ))}
                  </TableFooter>
                </Table>
              </div>
              {shop ? (
                <dl className="mt-2 flex flex-col gap-1 text-small md:hidden" data-testid="invoice-totals-phone">
                  {totals.map((r) => (
                    <div
                      key={r.label}
                      className={`flex justify-between gap-3 ${r.strong ? "text-body font-semibold" : ""}`}
                    >
                      <dt>{r.label}</dt>
                      <dd>{r.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {d.profit ? <ShopProfit profit={d.profit} /> : null}
              {d.extra?.account_id ? (
                <p className="mt-2 text-small text-muted-foreground">
                  {t("core.shop.extra_paid_apart", { amount: money.full(iqdOf(d.extra.base_minor)) })}
                </p>
              ) : null}
            </Panel>
            <div className="grid gap-4 md:grid-cols-2">
              <Panel title={t("core.invoice.payments")}>
                {d.payments.length === 0 ? (
                  <p className="text-small text-muted-foreground">{t("core.invoice.no_payments")}</p>
                ) : (
                  <ul className="flex flex-col divide-y text-small">
                    {d.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                        <span className="min-w-0">
                          <bdi dir="ltr">{p.number}</bdi> · {fmt.date(p.date)} · {t(`core.method.${p.method}`)}
                          {p.settled ? (
                            <span className="block text-caption text-muted-foreground">
                              {t("core.shop.settled_of_debt", { amount: money.full(p.settled) })}
                            </span>
                          ) : null}
                          {shop && p.cheque ? (
                            <span className="mt-1 block">
                              <ShopChequeActions cheque={p.cheque} />
                            </span>
                          ) : null}
                        </span>
                        <span className="flex items-center gap-1">
                          <Amount value={money.amount(p.amount)} tone="profit" />
                          {shop && mayUndo && d.status === "posted" ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={t("core.shop.payment_undo", { number: p.number })}
                              title={t("core.shop.payment_undo", { number: p.number })}
                              onClick={() => setTakeBack({ id: p.id, number: p.number })}
                              data-testid="payment-undo"
                            >
                              <Undo2 aria-hidden />
                            </Button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex justify-between border-t pt-2 text-small font-medium">
                  <span>{t("core.invoice.paid")}</span>
                  <Amount value={money.amount(d.paid)} />
                </div>
              </Panel>
              {shop && d.status === "posted" ? <ShopMoves moves={d.moves ?? []} /> : null}
              {kind === "sale" ? (
                <Panel title={t("core.invoice.receiver_name")}>
                  <ReceiverName
                    key={`${id}:${d.receiver_name ?? ""}`}
                    id={id}
                    name={d.receiver_name ?? ""}
                    kind={kind}
                  />
                </Panel>
              ) : null}
              <Panel title={t("core.invoice.notes")}>
                <InvoiceNotes key={`${id}:${d.notes ?? ""}`} id={id} notes={d.notes ?? ""} />
              </Panel>
              <AttachmentsPanel
                key={`att-${id}`}
                ownerKind="invoice"
                ownerId={id}
                onSlipApply={
                  d.status === "posted" && !isReturn
                    ? (slip) =>
                        navigate({
                          to: "/money",
                          search: {
                            new: kind === "sale" ? "receipt" : "payment",
                            party: d.party_id,
                            invoice: d.id,
                            amount: due?.minor,
                            slip_amount: toBaseAmount(slip.amount, slip.unit, baseUnit()),
                            slip_date: slip.date,
                            slip_ref: slip.reference,
                          },
                        })
                    : undefined
                }
              />
            </div>
          </>
        ) : null}
      </QueryState>

      {confirm ? (
        <ReasonDialog
          title={t("core.invoice.void_title")}
          description={t(
            shop && d && !decIsZero(d.paid.minor) ? "core.shop.void_with_payments" : "core.invoice.void_body",
          )}
          submitLabel={t("core.invoice.void")}
          pending={voidIt.isPending}
          error={voidIt.error ? errorText(voidIt.error) : null}
          onClose={() => setConfirm(false)}
          onSubmit={(reason) =>
            voidIt.mutate(
              { id, reason, ...(shop ? { with_payments: true } : {}) },
              {
                onSuccess: () => {
                  setConfirm(false);
                  toast.add({ title: t("core.invoice.voided_toast"), type: "success" });
                },
              },
            )
          }
          testId="invoice-void-dialog"
        />
      ) : null}
      {takeBack ? (
        <ReasonDialog
          title={t("core.shop.payment_undo", { number: takeBack.number })}
          description={t("core.shop.payment_undo_body")}
          submitLabel={t("core.shop.payment_undo_ok")}
          pending={voidPayment.isPending}
          error={voidPayment.error ? errorText(voidPayment.error) : null}
          onClose={() => setTakeBack(null)}
          onSubmit={(reason) =>
            voidPayment.mutate({ id: takeBack.id, date: workingDate(), reason }, { onSuccess: () => setTakeBack(null) })
          }
          testId="payment-undo-dialog"
        />
      ) : null}
      <Dialog open={reverting} onOpenChange={setReverting}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("core.invoice.to_proforma")}</DialogTitle>
            <DialogDescription>{t("core.invoice.to_proforma_body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>{t("core.common.cancel")}</DialogClose>
            <Button disabled={convert.isPending} onClick={() => runConvert()} data-testid="invoice-to-proforma-confirm">
              {t("core.invoice.to_proforma")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {d && finalizing ? <ShopFinalize invoice={d} onClose={() => setFinalizing(false)} /> : null}
      {d && returning ? (
        <ReturnDialog
          invoice={d}
          onClose={() => setReturning(false)}
          onDone={(done) => navigate({ to: `${base[kind]}/${done}` })}
        />
      ) : null}
      {d ? (
        <PrintSheet
          open={preview}
          onOpenChange={setPreview}
          invoice={d}
          partyBalance={parties.data?.find((p) => p.id === d.party_id)?.balance}
        />
      ) : null}
    </Screen>
  );
}

export const SaleViewScreen = () => <InvoiceView kind="sale" />;
export const PurchaseViewScreen = () => <InvoiceView kind="purchase" />;

/** Who took the goods (TP-311); saved apart from the invoice, also after posting. */
function ReceiverName({ id, name, kind }: { id: string; name: string; kind: Kind }) {
  const t = useT();
  const known = useCoreQuery("core.invoice.list", { kind });
  const names = [
    ...new Set((known.data ?? []).map((r) => r.receiver_name?.trim()).filter((n): n is string => !!n)),
  ].sort();
  const toast = useToast();
  const errorText = useErrorText();
  const [value, setValue] = useState(name);
  const save = useCoreMutation("core.invoice.set_receiver");
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { id, name: value.trim() },
          {
            onSuccess: () => toast.add({ title: t("core.invoice.receiver_saved"), type: "success" }),
            onError: (error) => toast.add({ title: errorText(error), type: "error" }),
          },
        );
      }}
    >
      <SuggestInput
        aria-label={t("core.invoice.receiver_name")}
        value={value}
        maxLength={100}
        suggestions={names}
        history="invoice.receiver"
        example={t("core.example.person")}
        onValueChange={setValue}
        data-testid="invoice-receiver"
      />
      <Button
        type="submit"
        variant="outline"
        disabled={save.isPending || value.trim() === name}
        data-testid="invoice-receiver-save"
      >
        {t("core.common.save")}
      </Button>
    </form>
  );
}

/** The notes of an invoice stay editable in every state (TP-094); they carry no accounting effect. */
function InvoiceNotes({ id, notes }: { id: string; notes: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [value, setValue] = useState(notes);
  const save = useCoreMutation("core.invoice.describe");
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { id, notes: value.trim() },
          {
            onSuccess: () => toast.add({ title: t("core.invoice.notes_saved"), type: "success" }),
            onError: (error) => toast.add({ title: errorText(error), type: "error" }),
          },
        );
      }}
    >
      <SuggestInput
        aria-label={t("core.invoice.notes")}
        value={value}
        maxLength={500}
        history="invoice.notes"
        example={t("core.example.note")}
        onValueChange={setValue}
        data-testid="invoice-notes"
      />
      <Button
        type="submit"
        variant="outline"
        disabled={save.isPending || value.trim() === notes}
        data-testid="invoice-notes-save"
      >
        {t("core.common.save")}
      </Button>
    </form>
  );
}

/** The photo of one invoice line (TP-074): taken or picked in a dialog. */
function LinePhoto({ id, seq, name, has }: { id: string; seq: number; name: string; has: boolean }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const photo = useCoreQuery("core.invoice.line_photo", { id, seq }, open && has);
  const save = useCoreMutation("core.invoice.set_line_photo");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <>
      <Button
        variant={has ? "secondary" : "ghost"}
        size="icon-sm"
        className="ms-1"
        aria-label={`${t("core.invoice.line_photo")}: ${name}`}
        title={t("core.invoice.line_photo")}
        onClick={() => setOpen(true)}
        data-testid={`line-photo-${seq}`}
      >
        <Camera aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("core.invoice.line_photo")}</DialogTitle>
            <DialogDescription>{name}</DialogDescription>
          </DialogHeader>
          <PhotoField
            url={has ? photo.data?.data_url : null}
            alt={name}
            busy={save.isPending}
            onError={fail}
            onChange={(next) => save.mutate({ id, seq, photo: next }, { onError: fail })}
          />
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>{t("kit.close")}</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
