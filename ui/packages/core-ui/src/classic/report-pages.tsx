import type { AccountType, BankReportRow, ExpenseRow, ReportRow, SimpleProfitKey } from "@sarbast/client-core";
import { intStr, isoDate } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip, TableCell, TableRow } from "@sarbast/ui-kit";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { type ComponentType, type FormEvent, type ReactNode, useState } from "react";
import { addDaysIso, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { DateBox, Facts, Screen, SelectField } from "../ui";
import { useYearRange } from "../years";
import { accountLabel } from "./books";
import { type Column, CompanyLine, ListTable, RowAction } from "./kit";

/** The filters of a report and its "show" button; nothing changes until the button. */
function Filters({ children, onShow }: { children: ReactNode; onShow: () => void }) {
  const t = useT();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onShow();
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
      {children}
      <Button type="submit" data-testid="report-show">
        {t("core.classic.show_report")}
      </Button>
    </form>
  );
}

function DateFilter({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the date input is inside the label
    <label className="flex flex-col gap-1.5 text-small font-medium">
      {label}
      <DateBox value={value} onChange={onChange} />
    </label>
  );
}

function Report({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  return (
    <Screen title={title} description={<CompanyLine />} testId={testId}>
      <div className="flex flex-col gap-3">{children}</div>
    </Screen>
  );
}

function useDefaultRange() {
  const year = useYearRange();
  const today = workingDate();
  return { from: year?.from ?? addDaysIso(today, -30), to: year?.to ?? today };
}

/** "From / to" boxes: `applied` is what the table shows, the boxes follow the year until typed in. */
function useRange() {
  const fallback = useDefaultRange();
  const [typed, setTyped] = useState<{ from?: string; to?: string }>({});
  const [asked, setAsked] = useState<{ from?: string; to?: string }>({});
  const value = { from: typed.from || fallback.from, to: typed.to || fallback.to };
  return {
    value,
    applied: { from: isoDate(asked.from || fallback.from), to: isoDate(asked.to || fallback.to) },
    set: (patch: { from?: string; to?: string }) => setTyped((x) => ({ ...x, ...patch })),
    show: () => setAsked(value),
  };
}

function RangeFilters({ range }: { range: ReturnType<typeof useRange> }) {
  const t = useT();
  return (
    <Filters onShow={range.show}>
      <DateFilter label={t("core.classic.from")} value={range.value.from} onChange={(from) => range.set({ from })} />
      <DateFilter label={t("core.classic.to")} value={range.value.to} onChange={(to) => range.set({ to })} />
    </Filters>
  );
}

function ClassChip({ of }: { of: AccountType }) {
  const t = useT();
  return <StatusChip tone="info">{t(`core.classic.books.class.${of}`)}</StatusChip>;
}

/** One line per currency. */
function Sums({ of }: { of: Map<string, bigint> }) {
  const money = useMoney();
  return [...of].map(([unit, v]) => <div key={unit}>{money.full({ unit, minor: intStr(String(v)) })}</div>);
}

function perCurrency<T>(rows: readonly T[], unit: (r: T) => string, value: (r: T) => bigint) {
  const out = new Map<string, bigint>();
  for (const r of rows) out.set(unit(r), (out.get(unit(r)) ?? 0n) + value(r));
  return out;
}

// no start date, so there is no opening: debit less credit is what the bank holds or owes
const net = (r: BankReportRow) => BigInt(r.debit.minor) - BigInt(r.credit.minor);
const debitSide = (r: BankReportRow) => (net(r) > 0n ? net(r) : 0n);
const creditSide = (r: BankReportRow) => (net(r) < 0n ? -net(r) : 0n);

function TrialBalance() {
  const t = useT();
  const money = useMoney();
  const errorText = useErrorText();
  const year = useYearRange();
  const today = workingDate();
  const asOf = year && year.to < today ? year.to : today;
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const found = useCoreQuery("core.shop.bank_report", { to: isoDate(asked || asOf) });
  const rows = found.data?.rows ?? [];
  const side = (r: BankReportRow, v: bigint) => (v ? money.full({ unit: r.currency, minor: intStr(String(v)) }) : "-");
  const columns: Column<BankReportRow>[] = [
    { key: "code", label: t("core.classic.books.bank_code"), cell: (r) => r.code },
    { key: "name", label: t("core.classic.books.bank_name"), cell: (r) => r.name },
    { key: "class", label: t("core.classic.kind"), cell: (r) => <ClassChip of={r.class} /> },
    { key: "debit", label: t("core.classic.books.debit"), cell: (r) => side(r, debitSide(r)), end: true },
    { key: "credit", label: t("core.classic.books.credit"), cell: (r) => side(r, creditSide(r)), end: true },
  ];
  return (
    <Report title={t("core.report.name.trial_balance")} testId="classic-trial-balance">
      <Filters onShow={() => setAsked(typed)}>
        <DateFilter label={t("core.classic.date")} value={typed || asOf} onChange={setTyped} />
      </Filters>
      <QueryState pending={found.isPending} error={found.error ? errorText(found.error) : null}>
        <ListTable
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          empty={{ title: t("core.classic.books.no_banks") }}
          footer={
            <TableRow>
              <TableCell colSpan={3}>{t("core.classic.books.grand_total")}</TableCell>
              {[debitSide, creditSide].map((of, i) => (
                <TableCell key={i === 0 ? "debit" : "credit"} className="text-end tabular-nums">
                  <Sums of={perCurrency(rows, (r) => r.currency, of)} />
                </TableCell>
              ))}
            </TableRow>
          }
        />
      </QueryState>
    </Report>
  );
}

function AccountBalances() {
  const t = useT();
  const money = useMoney();
  const errorText = useErrorText();
  const found = useCoreQuery("core.shop.bank_report", {});
  const rows = found.data?.rows ?? [];
  const columns: Column<BankReportRow>[] = [
    { key: "code", label: t("core.classic.code"), cell: (r) => r.code },
    { key: "name", label: t("core.classic.name"), cell: (r) => r.name },
    { key: "class", label: t("core.classic.kind"), cell: (r) => <ClassChip of={r.class} /> },
    { key: "balance", label: t("core.classic.stock"), cell: (r) => money.full(r.balance), end: true },
  ];
  return (
    <Report title={t("core.shopmenu.balances")} testId="classic-balances">
      <QueryState pending={found.isPending} error={found.error ? errorText(found.error) : null}>
        <ListTable
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          empty={{ title: t("core.classic.books.no_banks") }}
          actions={(r) => (
            <RowAction to={`/banks/${r.id}`} name={r.name}>
              {t("core.classic.view")}
            </RowAction>
          )}
          footer={
            <TableRow>
              <TableCell colSpan={3}>{t("core.classic.books.balance_total")}</TableCell>
              <TableCell className="text-end tabular-nums">
                <Sums
                  of={perCurrency(
                    rows,
                    (r) => r.currency,
                    (r) => BigInt(r.balance.minor),
                  )}
                />
              </TableCell>
              <TableCell />
            </TableRow>
          }
        />
      </QueryState>
    </Report>
  );
}

interface DayRow {
  id: string;
  date: string;
  type: "invoice" | "receipt" | "payment" | "expense";
  text: string;
  to: string;
  reference: string;
  amount: ExpenseRow["amount"];
}

const DAY_KINDS = ["sale", "purchase", "receipt", "payment"] as const;

function Daybook() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const range = useRange();
  const found = useCoreQuery("core.report.run", { id: "daybook", ...range.applied });
  const expenses = useCoreQuery("core.expense.list", range.applied);

  const fromBooks = (r: ReportRow, i: number): DayRow[] => {
    const kind = DAY_KINDS.find((k) => k === r.kind);
    if (!kind) return [];
    const invoice = kind === "sale" || kind === "purchase";
    const id = String(r.doc_id ?? i);
    return [
      {
        id,
        date: String(r.date),
        type: invoice ? "invoice" : kind,
        text: `${t(`core.classic.books.day.${kind}`)} — ${String(r.number ?? "")}`,
        to: invoice ? `/${kind}s/${id}` : `/money/${id}`,
        reference: String((invoice ? r.party : r.memo || r.party) ?? ""),
        amount: r.amount as ExpenseRow["amount"],
      },
    ];
  };
  const rows: DayRow[] = [
    ...(found.data?.rows ?? []).flatMap(fromBooks),
    ...(expenses.data ?? [])
      .filter((e) => e.kind === "expense" && e.status === "posted")
      .map((e) => ({
        id: e.id,
        date: e.date,
        type: "expense" as const,
        text: e.note || `${t("core.classic.books.day.expense")} — ${e.number}`,
        to: `/expenses/${e.id}`,
        reference: e.number,
        amount: e.amount,
      })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));

  const columns: Column<DayRow>[] = [
    { key: "date", label: t("core.classic.date"), cell: (r) => fmt.date(r.date) },
    { key: "type", label: t("core.classic.kind"), cell: (r) => t(`core.classic.books.day.${r.type}`) },
    {
      key: "text",
      label: t("core.classic.books.memo"),
      cell: (r) => (
        <Link to={r.to} className="text-primary underline underline-offset-4">
          {r.text}
        </Link>
      ),
    },
    { key: "reference", label: t("core.classic.books.reference"), cell: (r) => r.reference || "-" },
    { key: "amount", label: t("core.classic.amount"), cell: (r) => money.full(r.amount), end: true },
  ];
  const failed = found.error ?? expenses.error;
  return (
    <Report title={t("core.shopmenu.daybook")} testId="classic-daybook">
      <RangeFilters range={range} />
      <QueryState pending={found.isPending || expenses.isPending} error={failed ? errorText(failed) : null}>
        <ListTable
          rows={rows}
          columns={columns}
          rowKey={(r) => `${r.type}-${r.id}`}
          empty={{ title: t("core.classic.books.day.empty") }}
        />
      </QueryState>
    </Report>
  );
}

function Profit() {
  const t = useT();
  const money = useMoney();
  const errorText = useErrorText();
  const range = useRange();
  const found = useCoreQuery("core.shop.profit_simple", range.applied);
  const names = useCoreQuery("core.currency.list", {}).data ?? [];
  const nameOf = (code: string) => names.find((c) => c.code === code)?.name ?? code;
  const currencies = found.data?.currencies ?? [];
  type Row = NonNullable<typeof found.data>["rows"][number];
  const all = found.data?.rows ?? [];
  const rows = all.filter((r) => r.key !== "net" && (r.key !== "fx" || r.amounts.some((a) => a.minor !== "0")));
  const bottom = all.find((r) => r.key === "net");
  const label = (key: SimpleProfitKey) => t(`core.classic.books.profit.${key}`);
  const result = (minor: string, unit: string) => {
    const v = BigInt(minor);
    const word = v > 0n ? "gain" : v < 0n ? "loss" : "even";
    return `${t(`core.classic.books.profit.${word}`)} ${money.full({ unit, minor: intStr(String(v < 0n ? -v : v)) })}`;
  };
  const columns: Column<Row>[] = [
    { key: "label", label: t("core.classic.books.memo"), cell: (r) => label(r.key) },
    ...currencies.map((code, i) => ({
      key: code,
      label: nameOf(code),
      cell: (r: Row) => (r.amounts[i] ? money.full(r.amounts[i]) : "-"),
      end: true,
    })),
  ];
  return (
    <Report title={t("core.report.name.profit_loss")} testId="classic-profit">
      <RangeFilters range={range} />
      <p className="text-small text-muted-foreground">
        {t("core.classic.books.profit.opening_note")}{" "}
        <Link to="/reports/account_balances" className="text-primary underline underline-offset-4">
          {t("core.classic.books.profit.balances_link")}
        </Link>
      </p>
      <p className="text-small text-muted-foreground">
        {currencies.length > 1 ? (
          t("core.classic.books.profit.two_note")
        ) : (
          <>
            {t("core.classic.books.profit.one_note")}{" "}
            <Link to="/settings/rates" className="text-primary underline underline-offset-4">
              {t("core.classic.books.profit.rates_link")}
            </Link>
          </>
        )}
      </p>
      <QueryState pending={found.isPending} error={found.error ? errorText(found.error) : null}>
        <ListTable
          rows={rows}
          columns={columns}
          rowKey={(r) => r.key}
          empty={{ title: t("core.classic.books.day.empty") }}
          footer={
            bottom ? (
              <TableRow data-testid="profit-net">
                <TableCell>{label("net")}</TableCell>
                {currencies.map((code, i) => (
                  <TableCell key={code} className="text-end tabular-nums">
                    {result(bottom.amounts[i]?.minor ?? "0", code)}
                  </TableCell>
                ))}
              </TableRow>
            ) : null
          }
        />
      </QueryState>
    </Report>
  );
}

const PAGES: Record<string, ComponentType> = {
  trial_balance: TrialBalance,
  daybook: Daybook,
  profit_loss: Profit,
  account_balances: AccountBalances,
};

/** The simple page for the reports of the menu, the full report screen for every other one. */
export const classicReport = (Full: ComponentType): ComponentType =>
  function Choose() {
    const { id = "" } = useParams({ strict: false }) as { id?: string };
    const Simple = PAGES[id];
    return Simple ? <Simple key={id} /> : <Full />;
  };

export function ClassicLedger() {
  const t = useT();
  const banks = useCoreQuery("core.money.accounts", {}).data ?? [];
  const search = useSearch({ strict: false }) as { account?: string };
  const range = useRange();
  const [typed, setTyped] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const picked = typed ?? search.account ?? "";
  const account = banks.find((b) => b.id === (asked ?? search.account));
  return (
    <Report title={t("core.shopmenu.ledger")} testId="classic-ledger">
      <Filters
        onShow={() => {
          setAsked(picked);
          range.show();
        }}
      >
        <SelectField
          label={t("core.classic.bank")}
          value={picked}
          onChange={setTyped}
          placeholder={t("core.classic.books.choose_bank")}
          options={banks.map((b) => ({ value: b.id, label: accountLabel(b) }))}
          testId="ledger-bank"
        />
        <DateFilter label={t("core.classic.from")} value={range.value.from} onChange={(from) => range.set({ from })} />
        <DateFilter label={t("core.classic.to")} value={range.value.to} onChange={(to) => range.set({ to })} />
      </Filters>
      {account?.ledger_id ? (
        <LedgerTable id={account.ledger_id} name={accountLabel(account)} range={range.applied} />
      ) : (
        <p className="text-muted-foreground">{t("core.classic.books.pick_bank_first")}</p>
      )}
    </Report>
  );
}

function LedgerTable({ id, name, range }: { id: string; name: string; range: { from: string; to: string } }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const found = useCoreQuery("core.ledger.page", { account_id: id, ...range, limit: 5000 });
  const data = found.data;
  type Row = NonNullable<typeof data>["rows"][number];
  const side = (m: Row["debit"]) => (m.minor === "0" ? "-" : money.full(m));
  const columns: Column<Row>[] = [
    { key: "date", label: t("core.classic.date"), cell: (r) => fmt.date(r.date) },
    { key: "memo", label: t("core.classic.books.memo"), cell: (r) => r.memo || r.doc_no },
    { key: "ref", label: t("core.classic.books.reference"), cell: (r) => <bdi dir="ltr">{r.doc_no || "-"}</bdi> },
    { key: "debit", label: t("core.classic.books.debit"), cell: (r) => side(r.debit), end: true },
    { key: "credit", label: t("core.classic.books.credit"), cell: (r) => side(r.credit), end: true },
    { key: "balance", label: t("core.classic.books.balance"), cell: (r) => money.full(r.balance), end: true },
  ];
  return (
    <QueryState pending={found.isPending} error={found.error ? errorText(found.error) : null}>
      {data ? (
        <>
          <h2 className="font-medium">{t("core.classic.books.bank_line", { name })}</h2>
          <Facts
            items={[
              { label: t("core.classic.books.opening"), value: money.full(data.opening) },
              { label: t("core.classic.books.tx_count"), value: fmt.number(data.total) },
              { label: t("core.classic.books.closing"), value: money.full(data.closing) },
            ]}
          />
          <ListTable
            rows={data.rows}
            columns={columns}
            rowKey={(r) => r.id}
            empty={{ title: t("core.classic.books.ledger_empty") }}
          />
        </>
      ) : null}
    </QueryState>
  );
}
