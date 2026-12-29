import { useYearRange } from "../years";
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
  QueryState,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { Paperclip } from "lucide-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useShop } from "../shop";
import {
  docPath,
  docStatusTone,
  docTypeKey,
  iqdOf,
  workingDate,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useMoney,
} from "../lib";
import { AttachmentsPanel } from "../attachments/attachments-panel";
import { copyAsNewJournal } from "./journal-copy";
import { Facts, FormDialog, plainAmount, ReasonDialog, Screen, DateBox } from "../ui";

const DOC_TYPES: readonly DocType[] = [
  "sale",
  "purchase",
  "receipt",
  "payment",
  "transfer",
  "journal",
  "gold_sale",
  "gold_voucher",
  "gold",
];

/** The papers a shop can have: none of the gold trade's. */
const SHOP_DOC_TYPES = DOC_TYPES.filter((d) => !d.startsWith("gold"));

/** Entries (hand-made journals and gold papers) have no screen of their own: a detail view opens instead. */
const hasEntry = (r: DocumentRow) =>
  r.type === "journal" || r.type === "gold" || r.type === "gold_sale" || r.type === "gold_voucher";

/** The journal list: hand-made entries, with the new-entry button on the page header. */
export function JournalListScreen() {
  return <DocumentsScreen onlyType="journal" />;
}

/** One posted entry with its lines (account, party, debit, credit). */
function EntryDetail({ doc, onClose }: { doc: DocumentRow; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const locale = useLocale();
  const errorText = useErrorText();
  const q = useCoreQuery("core.journal.get", { entry_id: doc.id });
  const navigate = useNavigate();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} data-testid="document-detail">
        <DialogHeader>
          <DialogTitle>{t("core.document.detail_title", { number: doc.number })}</DialogTitle>
          <DialogDescription>
            {fmt.date(doc.date)} · {t(docTypeKey(doc.type))}
            {q.data?.memo ? ` · ${q.data.memo}` : ""}
          </DialogDescription>
        </DialogHeader>
        {q.error ? (
          <p role="alert" className="text-small text-destructive">
            {errorText(q.error)}
          </p>
        ) : null}
        <table className="w-full text-small">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-start">{t("core.document.line_account")}</th>
              <th className="text-start">{t("core.money.party")}</th>
              <th className="text-end">{t("core.document.line_debit")}</th>
              <th className="text-end">{t("core.document.line_credit")}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data?.lines ?? []).map((l, i) => (
              <tr key={`${l.account}-${i}`}>
                <td>{l.account}</td>
                <td>{l.party}</td>
                <td className="text-end">{l.debit.minor !== "0" ? <Amount value={money.amount(l.debit)} /> : null}</td>
                <td className="text-end">
                  {l.credit.minor !== "0" ? <Amount value={money.amount(l.credit)} /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {doc.type === "journal" ? <AttachmentsPanel ownerKind="journal" ownerId={doc.id} /> : null}
        <DialogFooter>
          {doc.type === "journal" && q.data ? (
            <Button
              variant="outline"
              data-testid="document-copy-journal"
              onClick={() => {
                if (!q.data) return;
                copyAsNewJournal(q.data);
                onClose();
                void navigate({ to: "/journal/new" });
              }}
            >
              {t("core.document.copy_journal")}
            </Button>
          ) : null}
          <DialogClose render={<Button variant="outline" />}>{t("kit.close")}</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Every document in one list: date, number, type, party, amount, status and author. */
export function DocumentsScreen({ onlyType }: { onlyType?: DocType } = {}) {
  const docTypes = useShop() ? SHOP_DOC_TYPES : DOC_TYPES;
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const list = useCoreQuery("core.document.list", {});
  const search = useSearch({ strict: false }) as {
    status?: string;
    type?: string;
    from?: string;
    to?: string;
    find?: string;
    number?: string;
  };
  const [serial, setSerial] = useState(search.number ?? "");
  // an old number is outside the newest rows the list carries, so the server looks it up
  const found = useCoreQuery("core.document.list", serial ? { number: serial } : {});
  const { status } = search;
  const type = onlyType ?? search.type;
  // untouched boxes follow the fiscal year being looked at (the shop); a serial search looks everywhere
  const year = useYearRange();
  const [fromPick, setFrom] = useState<string | null>(search.from ?? (search.to ? "" : null));
  const [toPick, setTo] = useState<string | null>(search.to ?? (search.from ? "" : null));
  const from = fromPick ?? (serial ? "" : (year?.from ?? ""));
  const to = toPick ?? (serial ? "" : (year?.to ?? ""));
  const rows = (found.data ?? list.data ?? []).filter(
    (r) => (!from || r.date >= from) && (!to || r.date <= to) && (!onlyType || r.type === onlyType),
  );
  // Attachment counts for the badge column: one call per owner kind, the newest 200 rows each.
  const idsOf = (pick: (r: DocumentRow) => boolean) =>
    rows
      .filter(pick)
      .slice(0, 200)
      .map((r) => r.id);
  const journalIds = idsOf((r) => r.type === "journal");
  const invoiceIds = idsOf((r) => r.type === "sale" || r.type === "purchase");
  const journalCounts = useCoreQuery("core.attachment.counts", { owner_kind: "journal", owner_ids: journalIds });
  const invoiceCounts = useCoreQuery("core.attachment.counts", { owner_kind: "invoice", owner_ids: invoiceIds });
  const attachCount = (r: DocumentRow) =>
    (r.type === "journal" ? journalCounts.data?.counts[r.id] : invoiceCounts.data?.counts[r.id]) ?? 0;
  const voidPayment = useCoreMutation("core.payment.void");
  const reverseEntry = useCoreMutation("core.journal.reverse");
  const voidGold = useCoreMutation("core.document.void");
  const toast = useToast();
  const approve = useCoreMutation("core.journal.approve");
  const rejectEntry = useCoreMutation("core.journal.reject");
  const [approvingAll, setApprovingAll] = useState(false);
  const waiting = (list.data ?? []).filter((r) => r.approval_entry_id);
  const approveEntries = (entry_ids: string[]) =>
    approve.mutate(
      { entry_ids },
      {
        onSuccess: (r) => {
          setApprovingAll(false);
          toast.add({ title: t("core.document.approved_toast", { n: fmt.number(r.approved) }), type: "success" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  const [cancelling, setCancelling] = useState<DocumentRow | null>(null);
  const [detail, setDetail] = useState<DocumentRow | null>(null);
  const cancel = (r: DocumentRow, reason: string) => {
    const done = {
      onSuccess: () => {
        setCancelling(null);
        toast.add({ title: t("core.document.cancelled_toast", { number: r.number }), type: "success" });
      },
      onError: (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    };
    if (r.type === "journal" && r.approval_entry_id)
      rejectEntry.mutate({ entry_id: r.approval_entry_id, reason }, done);
    else if (r.type === "journal") reverseEntry.mutate({ entry_id: r.id, date: workingDate(), reason }, done);
    else if (r.type === "gold" || r.type === "gold_sale") voidGold.mutate({ id: r.id, reason }, done);
    else voidPayment.mutate({ id: r.id, date: workingDate(), reason }, done);
  };
  const sum = (of: readonly DocumentRow[]) => money.amount(iqdOf(decSum(of.map((r) => r.amount.minor))));

  // Drafts and cancelled papers move no money, so only posted ones are summed.
  const summary = docTypes
    .map((d) => {
      const of = rows.filter((r) => r.type === d && r.status === "posted");
      return { type: d, count: of.length, total: sum(of) };
    })
    .filter((s) => s.count > 0);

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
      id: "weight",
      header: t("core.document.weight"),
      align: "end",
      cell: (r) => (r.weight ? <Amount value={money.amount(r.weight)} /> : ""),
      sortValue: (r) => (r.weight ? money.key(r.weight) : ""),
      exportText: (r) => (r.weight ? plainAmount(r.weight) : ""),
      hideable: true,
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <StatusChip tone={r.approval_entry_id ? "warning" : docStatusTone[r.status]}>
            {t(r.approval_entry_id ? "core.status.waiting" : `core.status.${r.status}`)}
          </StatusChip>
          {r.reversed_by ? (
            <span className="text-small text-muted-foreground" data-testid="reversed-by">
              {t("core.document.reversed_by", { number: r.reversed_by })}
            </span>
          ) : null}
        </span>
      ),
      sortValue: (r) => r.status,
      groupText: (r) => t(`core.status.${r.status}`),
      exportText: (r) => t(`core.status.${r.status}`),
    },
    {
      id: "files",
      header: t("core.document.files"),
      align: "end",
      cell: (r) =>
        attachCount(r) > 0 ? (
          <span
            className="inline-flex min-w-6 items-center justify-center gap-1 rounded-full bg-muted px-2 text-small"
            title={t("core.document.files_count", { n: fmt.number(attachCount(r)) })}
            data-testid="document-files-badge"
          >
            <Paperclip className="size-3" aria-hidden />
            {fmt.number(attachCount(r))}
          </span>
        ) : (
          ""
        ),
      sortValue: (r) => attachCount(r),
      exportText: (r) => String(attachCount(r)),
      hideable: true,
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

  // Menu leaves: ?find=number|serial puts the cursor in the table search and says what to type.
  const { find } = search;
  useEffect(() => {
    if (!find) return;
    const box = document.querySelector<HTMLInputElement>(
      '[data-testid="documents-table"] input[type="search"], input[type="search"]',
    );
    box?.focus();
  }, [find, list.isPending]);

  const open = (r: DocumentRow, act?: "print" | "void") => {
    const path = docPath(r);
    if (path) navigate({ to: path, search: act ? { do: act } : {} });
    else if (hasEntry(r)) setDetail(r);
  };

  return (
    <Screen title={t("core.document.title")} description={t("core.document.description")}>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {find === "number" || find === "serial" ? (
          <p
            role="status"
            data-testid="doc-find-hint"
            className="rounded-md border border-border bg-muted px-3 py-2 text-small"
          >
            {t(find === "number" ? "core.document.find_number" : "core.document.find_serial")}
          </p>
        ) : null}
        {waiting.length > 0 ? (
          <div
            role="status"
            data-testid="documents-waiting"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted px-3 py-2 text-small"
          >
            <span>{t("core.document.waiting", { n: fmt.number(waiting.length) })}</span>
            <Button variant="outline" onClick={() => setApprovingAll(true)} data-testid="documents-approve-all">
              {t("core.document.approve_all")}
            </Button>
          </div>
        ) : null}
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
              options: docTypes.map((d) => ({ value: d, label: t(docTypeKey(d)) })),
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
              <DateBox className="w-60" aria-label={t("core.report.from")} value={from} onChange={(v) => setFrom(v)} />
              <DateBox className="w-60" aria-label={t("core.report.to")} value={to} onChange={(v) => setTo(v)} />
            </>
          }
          initialSort={{ id: "date", desc: true }}
          pageSize={100}
          onRowClick={(r) => open(r)}
          rowMenu={(r) => {
            const invoice = r.type === "sale" || r.type === "purchase";
            const payment = r.type === "receipt" || r.type === "payment" || r.type === "transfer";
            return [
              { label: t("core.common.open"), onRun: () => open(r), disabled: !docPath(r) && !hasEntry(r) },
              { label: t("core.common.copy_number"), onRun: () => void navigator.clipboard?.writeText(r.number) },
              ...(r.approval_entry_id
                ? [
                    {
                      label: t("core.document.approve"),
                      onRun: () => approveEntries(r.approval_entry_id ? [r.approval_entry_id] : []),
                    },
                    {
                      label: t("core.document.reject"),
                      onRun: () => (invoice ? open(r, "void") : setCancelling(r)),
                    },
                  ]
                : []),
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
      {cancelling ? (
        <ReasonDialog
          title={t(
            cancelling.approval_entry_id
              ? "core.document.reject_title"
              : cancelling.type === "journal"
                ? "core.document.reverse_title"
                : "core.document.void_title",
            { number: cancelling.number },
          )}
          description={cancelling.approval_entry_id ? undefined : t("core.document.cancel_body")}
          submitLabel={t(
            cancelling.approval_entry_id
              ? "core.document.reject"
              : cancelling.type === "journal"
                ? "core.document.reverse"
                : "core.invoice.void",
          )}
          pending={rejectEntry.isPending || voidPayment.isPending || reverseEntry.isPending || voidGold.isPending}
          onClose={() => setCancelling(null)}
          onSubmit={(reason) => cancel(cancelling, reason)}
          testId="document-cancel"
        />
      ) : null}
      {approvingAll ? (
        <FormDialog
          open
          onOpenChange={(o) => !o && setApprovingAll(false)}
          title={t("core.document.approve_all")}
          description={t("core.document.approve_all_body")}
          submitLabel={t("core.document.approve_all")}
          pending={approve.isPending}
          onSubmit={() => approveEntries(waiting.flatMap((r) => (r.approval_entry_id ? [r.approval_entry_id] : [])))}
          testId="documents-approve-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
      {detail ? <EntryDetail doc={detail} onClose={() => setDetail(null)} /> : null}
    </Screen>
  );
}
