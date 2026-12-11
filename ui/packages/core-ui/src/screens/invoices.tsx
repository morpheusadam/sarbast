import { decIsZero, decSub, type InvoiceSummary, type Money } from "@sarbast/client-core";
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
  Kbd,
  KEYS,
  matchKey,
  QueryState,
  StatusChip,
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
import { Ban, HandCoins, Plus, Printer, X } from "lucide-react";
import { useEffect, useState } from "react";
import { docStatusTone, iqdOf, payStatusTone, useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Facts, Panel, Screen } from "../ui";
import { InvoiceForm } from "./invoice-entry";
import { PrintSheet } from "./print";

type Kind = "sale" | "purchase";
const base = { sale: "/sales", purchase: "/purchases" } as const;

/** Sales or purchase invoices with search, filters, sort and paging. */
function InvoiceList({ kind }: { kind: Kind }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const list = useCoreQuery("core.invoice.list", { kind });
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
        <>
          {kind === "sale" && einvoice.data?.available ? (
            <Button variant="outline" render={<Link to="/tax-portal" />} data-testid="tax-portal-open">
              {t("core.einvoice.title")}
            </Button>
          ) : null}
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
  // the document list's row menu opens a document with a command
  const { do: act } = useSearch({ strict: false }) as { do?: string };
  const [confirm, setConfirm] = useState(act === "void");
  const [preview, setPreview] = useState(act === "print");
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const d = inv.data;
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
            <Button variant="outline" onClick={() => setPreview(true)}>
              <Printer aria-hidden />
              {t("core.invoice.print")}
              <Kbd className="max-md:hidden">{KEYS.print.label}</Kbd>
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
