import { decIsZero, decSum, type LedgerLine } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, type DataColumn, DataTable, Input, KEYS, Lookup, matchKey, QueryState } from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { docPath, docTypeKey, iqdOf, useCoreQuery, useErrorText, useMoney } from "../lib";
import { plainAmount, Screen } from "../ui";

/** Every posting to one account with the running balance; F2 picks the account. */
export function LedgerScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.account.list", {});
  const documents = useCoreQuery("core.document.list", {});
  const leaves = (accounts.data ?? []).filter((a) => !a.is_group);
  const search = useSearch({ strict: false }) as { account?: string; from?: string; to?: string };
  const accountId = search.account ?? leaves[0]?.id ?? "";
  const account = leaves.find((a) => a.id === accountId);
  const ledger = useCoreQuery("core.ledger.get", { account_id: accountId }, accountId !== "");
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const rows = (ledger.data ?? []).filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchKey(event, "find")) return;
      event.preventDefault();
      picker.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pathOf = (r: LedgerLine) => {
    const doc = (documents.data ?? []).find((d) => d.number === r.doc_no && d.type === r.doc_type);
    return doc ? docPath(doc) : null;
  };
  const open = (r: LedgerLine) => {
    const path = pathOf(r);
    if (path) navigate({ to: path });
  };
  const total = (of: readonly LedgerLine[], side: "debit" | "credit") =>
    money.amount(iqdOf(decSum(of.map((r) => r[side].minor))));

  const columns: DataColumn<LedgerLine>[] = [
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
      cell: (r) => <bdi dir="ltr">{r.doc_no}</bdi>,
      filterText: (r) => r.doc_no,
      exportText: (r) => r.doc_no,
    },
    {
      id: "type",
      header: t("core.money.kind"),
      cell: (r) => t(docTypeKey(r.doc_type)),
      groupText: (r) => t(docTypeKey(r.doc_type)),
      exportText: (r) => t(docTypeKey(r.doc_type)),
      hideable: true,
    },
    {
      id: "memo",
      header: t("core.journal.memo"),
      cell: (r) => <bdi dir="auto">{r.memo}</bdi>,
      filterText: (r) => r.memo,
      exportText: (r) => r.memo,
      hideable: true,
    },
    {
      id: "debit",
      header: t("core.report.col.debit"),
      align: "end",
      cell: (r) => (decIsZero(r.debit.minor) ? null : <Amount value={money.amount(r.debit)} tone="debit" />),
      exportText: (r) => plainAmount(r.debit),
      footer: (of) => <Amount value={total(of, "debit")} tone="debit" />,
    },
    {
      id: "credit",
      header: t("core.report.col.credit"),
      align: "end",
      cell: (r) => (decIsZero(r.credit.minor) ? null : <Amount value={money.amount(r.credit)} tone="credit" />),
      exportText: (r) => plainAmount(r.credit),
      footer: (of) => <Amount value={total(of, "credit")} tone="credit" />,
    },
    {
      id: "balance",
      header: t("core.contact.balance"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.balance)} className="font-medium" />,
      exportText: (r) => plainAmount(r.balance),
    },
  ];

  return (
    <Screen
      title={t("core.ledger.title")}
      description={account ? `${account.code} · ${account.name}` : t("core.ledger.description")}
    >
      <div className="flex w-full items-center gap-2 md:w-96">
        <Lookup
          ref={picker}
          testId="ledger-account"
          label={t("core.report.col.account")}
          empty={t("kit.no_results")}
          columns={[
            { label: t("core.report.col.account") },
            { label: t("core.report.col.code") },
            { label: t("core.contact.balance"), end: true },
          ]}
          options={leaves.map((a) => ({
            id: a.id,
            label: `${a.code} · ${a.name}`,
            search: a.code,
            exact: [a.code],
            cells: [a.name, a.code, money.amount(a.balance)],
          }))}
          value={accountId}
          onSelect={(v) => navigate({ to: "/ledger", search: { account: v } })}
        />
        <kbd dir="ltr" className="text-caption text-muted-foreground">
          {KEYS.find.label}
        </kbd>
      </div>
      <QueryState
        pending={accounts.isPending || ledger.isPending}
        error={ledger.error ? errorText(ledger.error) : accounts.error ? errorText(accounts.error) : null}
        onRetry={() => ledger.refetch()}
        rows={8}
      >
        <DataTable
          viewKey="ledger"
          testId="ledger-table"
          caption={t("core.ledger.title")}
          columns={columns}
          rows={rows}
          rowId={(r) => `${r.doc_no}-${r.date}-${r.balance.minor}`}
          searchText={(r) => `${r.doc_no} ${r.memo}`}
          filters={[
            {
              id: "type",
              label: t("core.money.kind"),
              value: (r) => r.doc_type,
              options: [...new Set(rows.map((r) => r.doc_type))].map((d) => ({ value: d, label: t(docTypeKey(d)) })),
            },
            {
              id: "side",
              label: t("core.ledger.side"),
              value: (r) => (decIsZero(r.debit.minor) ? "credit" : "debit"),
              options: (["debit", "credit"] as const).map((s) => ({ value: s, label: t(`core.report.col.${s}`) })),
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
          pageSize={100}
          onRowClick={open}
          rowMenu={(r) => [
            { label: t("core.common.open"), onRun: () => open(r), disabled: !pathOf(r) },
            { label: t("core.common.copy_number"), onRun: () => void navigator.clipboard?.writeText(r.doc_no) },
          ]}
          exportName={account ? `ledger-${account.code}` : "ledger"}
          emptyText={t("core.ledger.empty")}
        />
      </QueryState>
    </Screen>
  );
}
