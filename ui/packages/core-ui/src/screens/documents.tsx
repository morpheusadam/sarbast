import { serialQuery } from "@sotun/kit";
import { decSum, type DocType, type DocumentRow } from "@sarbast/client-core";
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
  QueryState,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import {
  docPath,
  docStatusTone,
  docTypeKey,
  iqdOf,
  todayIso,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useMoney,
} from "../lib";
import { Facts, plainAmount, Screen } from "../ui";

const DOC_TYPES: readonly DocType[] = ["sale", "purchase", "receipt", "payment", "transfer", "journal"];

/** Every document in one list: date, number, type, party, amount, status and author. */
export function DocumentsScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const list = useCoreQuery("core.document.list", {});
  const [serial, setSerial] = useState("");
  // an old number is outside the newest rows the list carries, so the server looks it up
  const found = useCoreQuery("core.document.list", serial ? { number: serial } : {});
  const search = useSearch({ strict: false }) as { status?: string; type?: string; from?: string; to?: string };
  const { status, type } = search;
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const rows = (found.data ?? list.data ?? []).filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
  const voidPayment = useCoreMutation("core.payment.void");
  const reverseEntry = useCoreMutation("core.journal.reverse");
  const toast = useToast();
  const locale = useLocale();
  const [cancelling, setCancelling] = useState<DocumentRow | null>(null);
  const cancel = (r: DocumentRow) => {
    const done = {
      onSuccess: () => {
        setCancelling(null);
        toast.add({ title: t("core.document.cancelled_toast", { number: r.number }), type: "success" });
      },
      onError: (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    };
    if (r.type === "journal") reverseEntry.mutate({ entry_id: r.id, date: todayIso() }, done);
    else voidPayment.mutate({ id: r.id, date: todayIso() }, done);
  };
  const sum = (of: readonly DocumentRow[]) => money.amount(iqdOf(decSum(of.map((r) => r.amount.minor))));

  // Drafts and cancelled papers move no money, so only posted ones are summed.
  const summary = DOC_TYPES.map((d) => {
    const of = rows.filter((r) => r.type === d && r.status === "posted");
    return { type: d, count: of.length, total: sum(of) };
  }).filter((s) => s.count > 0);

  const columns: DataColumn<DocumentRow>[] = [
    {
      id: "date",
      header: t("core.invoice.date"),
      cell: (r) => fmt.date(r.date),
      sortValue: (r) => r.date,
      groupText: (r) => fmt.date(r.date),
      exportText: (r) => r.date,
      footer: t("core.report.col.total"),
    },
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => (
        <bdi dir="ltr" className="font-medium">
          {r.number}
        </bdi>
      ),
      sortValue: (r) => r.number,
      filterText: (r) => r.number,
      exportText: (r) => r.number,
    },
    {
      id: "type",
      header: t("core.money.kind"),
      cell: (r) => t(docTypeKey(r.type)),
      sortValue: (r) => r.type,
      groupText: (r) => t(docTypeKey(r.type)),
      exportText: (r) => t(docTypeKey(r.type)),
    },
    {
      id: "party",
      header: t("core.money.party"),
      cell: (r) => r.party_name || t("core.common.none"),
      sortValue: (r) => r.party_name,
      filterText: (r) => r.party_name,
      groupText: (r) => r.party_name || t("core.common.none"),
      exportText: (r) => r.party_name,
    },
    {
      id: "amount",
      header: t("core.money.amount"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.amount)} />,
      sortValue: (r) => money.key(r.amount),
      exportText: (r) => plainAmount(r.amount),
      footer: (of) => <Amount value={sum(of)} />,
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>,
      sortValue: (r) => r.status,
      groupText: (r) => t(`core.status.${r.status}`),
      exportText: (r) => t(`core.status.${r.status}`),
    },
    {
      id: "by",
      header: t("core.document.created_by"),
      cell: (r) => r.created_by,
      filterText: (r) => r.created_by,
      exportText: (r) => r.created_by,
      hideable: true,
    },
  ];

  const open = (r: DocumentRow, act?: "print" | "void") => {
    const path = docPath(r);
    if (path) navigate({ to: path, search: act ? { do: act } : {} });
  };

  return (
    <Screen title={t("core.document.title")} description={t("core.document.description")}>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {summary.length > 0 ? (
          <section aria-label={t("core.document.summary")} data-testid="document-summary" className="mb-4">
            <Facts
              items={summary.map((s) => ({
                label: `${t(docTypeKey(s.type))} (${fmt.number(s.count)})`,
                value: <Amount value={s.total} />,
              }))}
            />
          </section>
        ) : null}
        <DataTable
          testId="document-table"
          viewKey="documents"
          onSearch={(q) => setSerial(serialQuery(q))}
          caption={t("core.document.title")}
          columns={columns}
          rows={rows}
          rowId={(r) => `${r.type}-${r.id}`}
          searchText={(r) => `${r.number} ${r.party_name} ${r.created_by}`}
          initialFacets={{ ...(status ? { status } : {}), ...(type ? { type } : {}) }}
          filters={[
            {
              id: "type",
              label: t("core.money.kind"),
              value: (r) => r.type,
              options: DOC_TYPES.map((d) => ({ value: d, label: t(docTypeKey(d)) })),
            },
            {
              id: "status",
              label: t("core.invoice.status"),
              value: (r) => r.status,
              options: (["draft", "posted", "void"] as const).map((s) => ({ value: s, label: t(`core.status.${s}`) })),
            },
          ]}
          toolbar={
            <>
              <Input
                type="date"
                dir="ltr"
                className="w-40"
                aria-label={t("core.report.from")}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <Input
                type="date"
                dir="ltr"
                className="w-40"
                aria-label={t("core.report.to")}
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </>
          }
          initialSort={{ id: "date", desc: true }}
          pageSize={100}
          onRowClick={(r) => open(r)}
          rowMenu={(r) => {
            const invoice = r.type === "sale" || r.type === "purchase";
            const payment = r.type === "receipt" || r.type === "payment" || r.type === "transfer";
            return [
              { label: t("core.common.open"), onRun: () => open(r), disabled: !docPath(r) },
              { label: t("core.common.copy_number"), onRun: () => void navigator.clipboard?.writeText(r.number) },
              ...(invoice ? [{ label: t("core.common.print"), onRun: () => open(r, "print") }] : []),
              ...(invoice && r.status === "posted"
                ? [{ label: t("core.invoice.void"), onRun: () => open(r, "void") }]
                : []),
              ...(payment && r.status === "posted"
                ? [{ label: t("core.invoice.void"), onRun: () => setCancelling(r) }]
                : []),
              ...(r.reversible ? [{ label: t("core.document.reverse"), onRun: () => setCancelling(r) }] : []),
            ];
          }}
          exportName="documents"
          selectable
          bulkActions={(selected) => (
            <span className="text-small text-muted-foreground">
              {t("core.document.selected_total", { amount: sum(selected) })}
            </span>
          )}
          emptyText={t("core.document.empty")}
        />
      </QueryState>
      <Dialog open={cancelling !== null} onOpenChange={(o) => !o && setCancelling(null)}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>
              {t(cancelling?.type === "journal" ? "core.document.reverse_title" : "core.document.void_title", {
                number: cancelling?.number ?? "",
              })}
            </DialogTitle>
            <DialogDescription>{t("core.document.cancel_body")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>{t("core.common.cancel")}</DialogClose>
            <Button
              variant="destructive"
              disabled={voidPayment.isPending || reverseEntry.isPending}
              data-testid="document-cancel-confirm"
              onClick={() => cancelling && cancel(cancelling)}
            >
              {t(cancelling?.type === "journal" ? "core.document.reverse" : "core.invoice.void")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Screen>
  );
}
