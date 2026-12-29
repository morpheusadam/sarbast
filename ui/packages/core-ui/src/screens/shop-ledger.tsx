import { capCall, capQuery, decIsZero, type LedgerPage, useCoreClient } from "@sarbast/client-core";
import { useYearRange } from "../years";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  downloadXlsx,
  Lookup,
  QueryState,
  useToast,
  type XlsxCell,
} from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useCoreQuery, useErrorText, useMoney } from "../lib";
import { DateBox, plainAmount, Screen } from "../ui";
import { allPages, bookPath, PHONE_CARDS } from "./shop-books";

type Line = LedgerPage["rows"][number];

const SIZE = 100;
/** The page size print and Excel fetch with, until the whole period is in. */
const CHUNK = 5000;

/** The shop's account book: opening, every line of the period with its balance, closing. */
export function ShopLedger() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const search = useSearch({ strict: false }) as { account?: string; from?: string; to?: string };
  const client = useCoreClient();
  const accounts = useCoreQuery("core.account.list", {});
  const leaves = (accounts.data ?? []).filter((a) => !a.is_group);
  const accountId = search.account ?? leaves[0]?.id ?? "";
  const account = leaves.find((a) => a.id === accountId);
  // untouched boxes follow the fiscal year being looked at
  const year = useYearRange();
  const [fromPick, setFrom] = useState<string | null>(search.from ?? (search.to ? "" : null));
  const [toPick, setTo] = useState<string | null>(search.to ?? (search.from ? "" : null));
  const from = fromPick ?? year?.from ?? "";
  const to = toPick ?? year?.to ?? "";
  const [typed, setTyped] = useState("");
  const [word, setWord] = useState("");
  // pages counted back from the newest: the book opens at today
  const [back, setBack] = useState(0);
  // the whole period, held only while it prints
  const [sheet, setSheet] = useState<LedgerPage | null>(null);
  const toast = useToast();
  const filter = {
    account_id: accountId,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(word.trim() ? { search: word.trim() } : {}),
  };
  // the rows stay while the next ones load, so the table and its search box are never torn down
  const list = useQuery({
    ...capQuery(client, "core.ledger.page", { ...filter, latest: true, offset: back * SIZE, limit: SIZE }),
    enabled: accountId !== "",
    placeholderData: (previous, query) =>
      query && JSON.stringify(query.queryKey).includes(accountId) ? previous : undefined,
  });
  const data = list.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / SIZE));

  const head = [
    t("core.invoice.date"),
    t("core.invoice.number"),
    t("core.money.party"),
    t("core.journal.memo"),
    t("core.report.col.debit"),
    t("core.report.col.credit"),
    t("core.contact.balance"),
  ];

  const withAll = (use: (full: LedgerPage) => void) =>
    void allPages((offset) => capCall(client, "core.ledger.page", { ...filter, offset, limit: CHUNK })).then(
      use,
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  const excel = (full: LedgerPage) => {
    const figure = (value: Line["debit"]): XlsxCell => ({ number: plainAmount(value) });
    const blank = "";
    downloadXlsx(
      `ledger-${account?.code ?? ""}`,
      [
        head,
        [blank, blank, blank, t("core.ledger.opening"), blank, blank, figure(full.opening)],
        ...full.rows.map((r): XlsxCell[] => [
          r.date,
          r.doc_no,
          r.party,
          r.memo,
          figure(r.debit),
          figure(r.credit),
          figure(r.balance),
        ]),
        [blank, blank, blank, t("core.ledger.closing"), figure(full.debit), figure(full.credit), figure(full.closing)],
      ],
      { sheet: t("core.ledger.title"), rtl: document.documentElement.dir === "rtl" },
    );
  };

  useEffect(() => {
    if (typed === word) return;
    const timer = window.setTimeout(() => {
      setWord(typed);
      setBack(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [typed, word]);

  useEffect(() => {
    if (!sheet) return;
    const done = () => setSheet(null);
    window.addEventListener("afterprint", done, { once: true });
    const timer = window.setTimeout(() => window.print(), 100);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", done);
    };
  }, [sheet]);

  const open = (r: Line) => void navigate(bookPath(r.doc_type, r.doc_id, r.doc_no));
  // on a phone each line is a card, so the figures carry their own names
  const named = (name: string, value: Line["debit"], tone?: "debit" | "credit", className?: string) => (
    <>
      <span className="me-1 text-muted-foreground md:hidden">{name}</span>
      <Amount value={money.amount(value)} tone={tone} className={className} />
    </>
  );

  const columns: DataColumn<Line>[] = [
    { id: "date", header: head[0] ?? "", cell: (r) => fmt.date(r.date) },
    { id: "number", header: head[1] ?? "", cell: (r) => <bdi dir="ltr">{r.doc_no}</bdi> },
    { id: "party", header: head[2] ?? "", cell: (r) => r.party && <bdi dir="auto">{r.party}</bdi>, hideable: true },
    { id: "memo", header: head[3] ?? "", cell: (r) => r.memo && <bdi dir="auto">{r.memo}</bdi>, hideable: true },
    {
      id: "debit",
      header: head[4] ?? "",
      align: "end",
      cell: (r) => (decIsZero(r.debit.minor) ? null : named(head[4] ?? "", r.debit, "debit")),
    },
    {
      id: "credit",
      header: head[5] ?? "",
      align: "end",
      cell: (r) => (decIsZero(r.credit.minor) ? null : named(head[5] ?? "", r.credit, "credit")),
    },
    {
      id: "balance",
      header: head[6] ?? "",
      align: "end",
      cell: (r) => named(head[6] ?? "", r.balance, undefined, "font-medium"),
    },
  ];

  return (
    <Screen
      title={t("core.ledger.title")}
      description={account ? `${account.code} · ${account.name}` : t("core.ledger.description")}
    >
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="w-full md:w-96">
          <Lookup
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
            onSelect={(v) => {
              setBack(0);
              void navigate({ to: "/ledger", search: { account: v } });
            }}
          />
        </div>
        <div className="flex w-full flex-col gap-1 md:w-60">
          <span className="text-caption text-muted-foreground" aria-hidden>
            {t("core.report.from")}
          </span>
          <DateBox
            aria-label={t("core.report.from")}
            placeholder={t("core.ledger.from_start")}
            value={from}
            onChange={(v) => {
              setFrom(v);
              setBack(0);
            }}
          />
        </div>
        <div className="flex w-full flex-col gap-1 md:w-60">
          <span className="text-caption text-muted-foreground" aria-hidden>
            {t("core.report.to")}
          </span>
          <DateBox
            aria-label={t("core.report.to")}
            placeholder={t("core.ledger.until_now")}
            value={to}
            onChange={(v) => {
              setTo(v);
              setBack(0);
            }}
          />
        </div>
        <Button variant="outline" onClick={() => withAll(setSheet)} data-testid="ledger-print">
          {t("core.common.print")}
        </Button>
        <Button variant="outline" onClick={() => withAll(excel)} data-testid="ledger-excel">
          {t("core.report.export_xlsx")}
        </Button>
      </div>
      <QueryState
        pending={accounts.isPending || (list.isPending && !data)}
        error={list.error ? errorText(list.error) : accounts.error ? errorText(accounts.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {data ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Figure data-testid="ledger-opening" label={t("core.ledger.opening")} value={money.amount(data.opening)} />
            <Figure data-testid="ledger-debit" label={t("core.report.col.debit")} value={money.amount(data.debit)} />
            <Figure data-testid="ledger-credit" label={t("core.report.col.credit")} value={money.amount(data.credit)} />
            <Figure data-testid="ledger-closing" label={t("core.ledger.closing")} value={money.amount(data.closing)} />
          </div>
        ) : null}
        {data?.holdings.length ? (
          <p className="text-caption text-muted-foreground" data-testid="ledger-holdings">
            {t("core.ledger.holdings")}{" "}
            {data.holdings.map((h) => (
              <Amount key={h.unit} value={money.amount(h)} className="ms-3 font-medium" />
            ))}
          </p>
        ) : null}
        <div className={`${PHONE_CARDS} ${sheet ? "print:hidden" : ""}`}>
          <DataTable
            viewKey="shop-ledger"
            testId="ledger-table"
            caption={t("core.ledger.title")}
            columns={columns}
            rows={data?.rows ?? []}
            rowId={(r) => r.id}
            searchText={(r) => `${r.doc_no} ${r.memo} ${r.party}`}
            onSearch={setTyped}
            pageSize={SIZE}
            onRowClick={open}
            rowMenu={(r) => [{ label: t("core.common.open"), onRun: () => open(r) }]}
            emptyText={t("core.ledger.empty")}
          />
        </div>
        {sheet ? (
          <div className="hidden print:block">
            <DataTable
              testId="ledger-sheet"
              caption={t("core.ledger.title")}
              columns={columns}
              rows={sheet.rows}
              rowId={(r) => r.id}
              pageSize={sheet.rows.length || 1}
              emptyText={t("core.ledger.empty")}
            />
          </div>
        ) : null}
        {pages > 1 && (
          <div className="flex items-center justify-center gap-3 print:hidden" data-testid="ledger-pager">
            <Button variant="outline" disabled={back + 1 >= pages} onClick={() => setBack(back + 1)}>
              {t("core.ledger.earlier")}
            </Button>
            <span className="text-caption text-muted-foreground" dir="ltr">
              {fmt.number(String(pages - back))} / {fmt.number(String(pages))}
            </span>
            <Button variant="outline" disabled={back === 0} onClick={() => setBack(back - 1)}>
              {t("core.ledger.later")}
            </Button>
          </div>
        )}
      </QueryState>
    </Screen>
  );
}

function Figure({ label, value, ...rest }: { label: string; value: string; "data-testid": string }) {
  return (
    <div className="rounded-lg border p-3" {...rest}>
      <div className="text-caption text-muted-foreground">{label}</div>
      <Amount value={value} className="font-semibold" />
    </div>
  );
}
