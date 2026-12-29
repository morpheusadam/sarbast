import {
  type BankLine,
  type Cheque,
  type ChequeStatus,
  decIsZero,
  decMul,
  decSub,
  decSum,
  intStr,
  isoDate,
  type Money,
} from "@sarbast/client-core";
import { baseUnit, dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  cn,
  type DataColumn,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  foldNumberText,
  Input,
  QueryState,
  StatCard,
  StatusChip,
  Textarea,
  useToast,
  SearchSelect,
} from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  CalendarCheck,
  CalendarClock,
  Plus,
  CheckCircle2,
  CircleAlert,
  Landmark,
  Link2,
  Lock,
  LockOpen,
  MoreHorizontal,
  Unlink,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  addDaysIso,
  todayIso,
  useCoreMutation,
  useCoreQuery,
  useDynamicT,
  useErrorText,
  useMoney,
  workingDate,
} from "../lib";
import { Panel, Screen, SelectField, TextField } from "../ui";
import { AverageDialog, ChequePrintDialog, EndorseDialog } from "./cheque-dialogs";
import { DaySheetButton } from "./day-sheet";
import { CHEQUE_TONE } from "./cheque-tone";
import { ShopCheques } from "./cheque-shop";
import { CashDayScreen } from "./cash-day";
import { useShop } from "../shop";

/** Next statuses a cheque may move to. */
const CHEQUE_NEXT: Record<ChequeStatus, ChequeStatus[]> = {
  on_hand: ["deposited", "bounced", "returned"],
  deposited: ["cleared", "bounced"],
  cleared: [],
  bounced: ["returned"],
  issued: ["paid", "bounced"],
  paid: [],
  endorsed: ["bounced"],
  returned: [],
};

/** Statuses whose money is still to come in or go out. */
const OPEN_CHEQUE: readonly ChequeStatus[] = ["on_hand", "deposited", "issued"];

const iqd = (minor: string): Money => ({ unit: baseUnit(), minor: intStr(minor) });

/** Received and issued cheques with due dates and status changes. */
export function ChequesScreen() {
  return useShop() ? <ShopCheques /> : <ChequeRegister />;
}

function ChequeRegister() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const locale = useLocale();
  const errorText = useErrorText();
  const list = useCoreQuery("core.cheque.list", {});
  const status = useCoreMutation("core.cheque.status");
  const soon = addDaysIso(todayIso(), 7);
  const rows = list.data ?? [];
  const sumOf = (pred: (c: Cheque) => boolean) => iqd(decSum(rows.filter(pred).map((c) => c.amount.minor)));
  const open = (c: Cheque) => OPEN_CHEQUE.includes(c.status);
  const [endorsing, setEndorsing] = useState<Cheque | null>(null);
  const [printing, setPrinting] = useState<Cheque | null>(null);
  // Menu leaves: ?view=average opens the average-date dialog, ?view=print asks which cheque to print.
  const { view } = useSearch({ strict: false }) as { view?: string };
  const [averaging, setAveraging] = useState(view === "average");
  const goNew = useNavigate();
  // a link from the home asks for one side's open cheques by when they fall due
  const { dir, due } = useSearch({ strict: false }) as { dir?: string; due?: string };
  const dueNow = (c: Cheque) =>
    due === "overdue"
      ? c.due_date < todayIso()
      : due === "today"
        ? c.due_date === todayIso()
        : c.due_date > todayIso() && c.due_date <= soon;
  const listed =
    dir || due ? rows.filter((c) => open(c) && (!dir || c.direction === dir) && (!due || dueNow(c))) : rows;

  const columns: DataColumn<Cheque>[] = [
    {
      id: "number",
      header: t("core.cheque.number"),
      cell: (r) => (
        <bdi dir="ltr" className="font-medium">
          {r.number}
        </bdi>
      ),
      sortValue: (r) => r.number,
    },
    {
      id: "direction",
      header: t("core.cheque.direction"),
      cell: (r) => t(`core.cheque.dir.${r.direction}`),
      sortValue: (r) => r.direction,
    },
    {
      id: "party",
      header: t("core.money.party"),
      cell: (r) => (
        <div className="flex flex-col">
          <span>{r.party_name}</span>
          {r.endorsed_to ? (
            <span className="text-caption text-muted-foreground">
              {t("core.cheque.endorsed_to", { name: r.endorsed_to })}
            </span>
          ) : null}
        </div>
      ),
      sortValue: (r) => r.party_name,
    },
    { id: "bank", header: t("core.cheque.bank"), cell: (r) => r.bank, hideable: true },
    {
      id: "received",
      header: t("core.cheque.received_date"),
      cell: (r) => (r.received_date ? fmt.date(r.received_date) : ""),
      sortValue: (r) => r.received_date ?? "",
      hideable: true,
    },
    {
      id: "written",
      header: t("core.cheque.written_date"),
      cell: (r) => (r.written_date ? fmt.date(r.written_date) : ""),
      sortValue: (r) => r.written_date ?? "",
      hideable: true,
    },
    {
      id: "due",
      header: t("core.invoice.due_date"),
      cell: (r) => (
        <span className={cn(open(r) && r.due_date <= soon && "font-medium text-warning")}>{fmt.date(r.due_date)}</span>
      ),
      sortValue: (r) => r.due_date,
    },
    {
      id: "amount",
      header: t("core.money.amount"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.amount)} className="font-medium" />,
      sortValue: (r) => money.key(r.amount),
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => <StatusChip tone={CHEQUE_TONE[r.status]}>{t(`core.cheque.status.${r.status}`)}</StatusChip>,
      sortValue: (r) => r.status,
    },
    {
      id: "actions",
      header: t("core.common.actions"),
      align: "end",
      cell: (r) =>
        CHEQUE_NEXT[r.status].length || r.direction === "issued" ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("core.cheque.change_status", { number: r.number })}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent dir={dirOf(locale)} align="end">
              {r.status === "on_hand" && r.direction === "received" ? (
                <DropdownMenuItem onClick={() => setEndorsing(r)}>{t("core.cheque.mark.endorsed")}</DropdownMenuItem>
              ) : null}
              {r.direction === "issued" ? (
                <DropdownMenuItem onClick={() => setPrinting(r)}>{t("core.cheque.print.button")}</DropdownMenuItem>
              ) : null}
              {CHEQUE_NEXT[r.status].map((s) => (
                <DropdownMenuItem
                  key={s}
                  onClick={() =>
                    status.mutate(
                      { id: r.id, status: s },
                      {
                        onSuccess: () =>
                          toast.add({
                            title: t("core.cheque.status_toast", {
                              number: r.number,
                              status: t(`core.cheque.status.${s}`),
                            }),
                            type: "success",
                          }),
                        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                      },
                    )
                  }
                >
                  {t(`core.cheque.mark.${s}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null,
    },
  ];

  return (
    <Screen
      title={t("core.cheque.title")}
      description={t("core.cheque.description")}
      actions={
        <>
          <Button onClick={() => goNew({ to: "/money", search: { new: "receipt" } })} data-testid="cheque-add-received">
            <Plus aria-hidden />
            {t("core.cheque.add.received")}
          </Button>
          <Button
            variant="outline"
            onClick={() => goNew({ to: "/money", search: { new: "payment" } })}
            data-testid="cheque-add-issued"
          >
            <Plus aria-hidden />
            {t("core.cheque.add.issued")}
          </Button>
          <Button variant="outline" onClick={() => setAveraging(true)} data-testid="cheque-average">
            <CalendarClock aria-hidden />
            {t("core.cheque.average.button")}
          </Button>
        </>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {view === "print" ? (
          <p
            role="status"
            data-testid="cheque-print-hint"
            className="rounded-md border border-border bg-muted px-3 py-2 text-small"
          >
            {t("core.cheque.print_hint")}
          </p>
        ) : null}
        <div className="grid gap-3 md:grid-cols-3">
          <StatCard
            label={t("core.cheque.to_collect")}
            value={<Amount value={money.amount(sumOf((c) => c.direction === "received" && open(c)))} />}
          />
          <StatCard
            label={t("core.cheque.to_pay")}
            value={<Amount value={money.amount(sumOf((c) => c.direction === "issued" && open(c)))} />}
          />
          <StatCard
            label={t("core.cheque.due_week")}
            value={fmt.number(String(rows.filter((c) => open(c) && c.due_date <= soon).length))}
          />
        </div>
        {dir || due ? (
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            data-testid="cheque-filter"
            onClick={() => goNew({ to: "/cheques", search: {}, replace: true })}
          >
            {dir ? t(`core.cheque.dir.${dir}` as never) : null}
            {due ? <span>{t(`core.shophome.due_${due}` as never)}</span> : null}
            <X aria-hidden />
          </Button>
        ) : null}
        <DataTable
          viewKey="ops"
          testId="cheque-table"
          caption={t("core.cheque.title")}
          columns={columns}
          rows={listed}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.party_name} ${r.bank}`}
          filters={[
            {
              id: "direction",
              label: t("core.cheque.direction"),
              value: (r) => r.direction,
              options: (["received", "issued"] as const).map((d) => ({ value: d, label: t(`core.cheque.dir.${d}`) })),
            },
            {
              id: "status",
              label: t("core.invoice.status"),
              value: (r) => r.status,
              options: (Object.keys(CHEQUE_TONE) as ChequeStatus[]).map((s) => ({
                value: s,
                label: t(`core.cheque.status.${s}`),
              })),
            },
          ]}
          initialSort={{ id: "due", desc: false }}
          emptyText={t("core.cheque.empty")}
        />
      </QueryState>
      {endorsing ? <EndorseDialog cheque={endorsing} onClose={() => setEndorsing(null)} /> : null}
      {printing ? <ChequePrintDialog cheque={printing} onClose={() => setPrinting(null)} /> : null}
      {averaging ? <AverageDialog cheques={rows.filter(open)} onClose={() => setAveraging(false)} /> : null}
    </Screen>
  );
}

type BankFilter = "all" | "open" | "matched" | "book";
const BANK_FILTERS: readonly BankFilter[] = ["all", "open", "matched", "book"];

/**
 * Bank reconciliation as one list: statement lines newest first with the balance
 * after each, matched in place; lines only in the books sit behind their own chip.
 */
export function BankRecScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.money.accounts", {});
  const banks = (accounts.data ?? []).filter((a) => a.kind === "bank");
  const [account, setAccount] = useState("");
  const accountId = account || banks[0]?.id || "";
  const rec = useCoreQuery("core.bankrec.get", { account_id: accountId }, !!accountId);
  const match = useCoreMutation("core.bankrec.match");
  const [filter, setFilter] = useState<BankFilter>("all");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const d = rec.data;
  const diff = d ? decSub(d.statement_balance.minor, d.book_balance.minor) : "0";
  const unmatched = d ? d.statement.filter((l) => !l.match_id).length : 0;

  const used = new Set((d?.statement ?? []).map((l) => l.match_id));
  const onlyBook = (d?.book ?? []).filter((l) => !l.match_id && !used.has(l.id));
  const closing = BigInt(d?.statement_balance.minor ?? "0");
  const statement = [...(d?.statement ?? [])]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((line, index, lines) => ({
      line,
      balance: lines.slice(0, index).reduce((rest, l) => rest - BigInt(l.amount.minor), closing),
    }));
  const shown = statement.filter(({ line }) =>
    filter === "open" ? !line.match_id : filter === "matched" ? !!line.match_id : filter === "all",
  );
  const counts: Record<BankFilter, number> = {
    all: statement.length,
    open: unmatched,
    matched: statement.length - unmatched,
    book: onlyBook.length,
  };

  const doMatch = (statementId: string, bookId: string | null) =>
    match.mutate(
      { statement_id: statementId, book_id: bookId },
      {
        onSuccess: () => {
          toast.add({
            title: t(bookId ? "core.bankrec.matched_toast" : "core.bankrec.unmatched_toast"),
            type: "success",
          });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  /** Book lines still free, the ones with the same amount first. */
  const candidates = (line: BankLine) =>
    [...onlyBook].sort(
      (a, b) => Number(b.amount.minor === line.amount.minor) - Number(a.amount.minor === line.amount.minor),
    );

  const amountOf = (line: BankLine) => (
    <Amount value={money.amount(line.amount)} tone={line.amount.minor.startsWith("-") ? "credit" : "debit"} />
  );
  const rowClass = "flex min-h-touch flex-wrap items-center gap-3 border-b px-3 py-2 text-small last:border-b-0";

  return (
    <Screen title={t("core.bankrec.title")} description={t("core.bankrec.description")}>
      <div className="w-full md:w-80">
        <SelectField
          label={t("core.money.account")}
          value={accountId}
          onChange={setAccount}
          options={banks.map((b) => ({ value: b.id, label: b.name }))}
          searchable
        />
      </div>
      <QueryState
        pending={accounts.isPending || (!!accountId && rec.isPending)}
        error={accounts.error || rec.error ? errorText(accounts.error ?? rec.error) : null}
        onRetry={() => void (accounts.error ? accounts : rec).refetch()}
        rows={8}
      >
        {d ? (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <StatCard
                label={t("core.bankrec.statement_balance")}
                value={<Amount value={money.amount(d.statement_balance)} />}
              />
              <StatCard
                label={t("core.bankrec.book_balance")}
                value={<Amount value={money.amount(d.book_balance)} />}
              />
              <StatCard
                label={t("core.bankrec.difference")}
                value={<Amount value={money.amount(iqd(diff))} />}
                hint={t("core.bankrec.unmatched", { count: unmatched })}
              />
            </div>
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">{t("core.bankrec.filter")}</legend>
              {BANK_FILTERS.map((f) => (
                <Button
                  key={f}
                  size="sm"
                  variant={filter === f ? "default" : "outline"}
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {t(`core.bankrec.filter_${f}`)} ({fmt.number(counts[f])})
                </Button>
              ))}
            </fieldset>
            <Panel
              title={t(filter === "book" ? "core.bankrec.book" : "core.bankrec.statement")}
              testId={filter === "book" ? "bankrec-book" : "bankrec-statement"}
            >
              {(filter === "book" ? onlyBook.length : shown.length) === 0 ? (
                <p className="text-small text-muted-foreground">{t("core.bankrec.empty")}</p>
              ) : null}
              <ul className="flex flex-col">
                {filter === "book"
                  ? onlyBook.map((l) => (
                      <li key={l.id} className={rowClass}>
                        <span className="w-24 shrink-0">{fmt.date(l.date)}</span>
                        <bdi dir="auto" className="min-w-0 flex-1 truncate">
                          {l.memo}
                        </bdi>
                        {amountOf(l)}
                      </li>
                    ))
                  : shown.map(({ line, balance }) => {
                      const options = line.match_id ? [] : candidates(line);
                      const choice =
                        picked[line.id] ?? options.find((o) => o.amount.minor === line.amount.minor)?.id ?? "";
                      const bookId = options.some((o) => o.id === choice) ? choice : "";
                      return (
                        <li key={line.id} className={rowClass}>
                          <span className="w-24 shrink-0">{fmt.date(line.date)}</span>
                          <bdi dir="auto" className="min-w-0 flex-1 truncate">
                            {line.memo}
                          </bdi>
                          {amountOf(line)}
                          <span className="w-32 text-end text-muted-foreground">
                            <Amount value={money.amount(iqd(String(balance)))} />
                          </span>
                          <span className="flex w-full items-center justify-end gap-2 md:w-96">
                            {line.match_id ? (
                              <>
                                <StatusChip tone="profit">{t("core.bankrec.matched")}</StatusChip>
                                <Button variant="ghost" size="sm" onClick={() => doMatch(line.id, null)}>
                                  <Unlink aria-hidden />
                                  {t("core.bankrec.unmatch")}
                                </Button>
                              </>
                            ) : (
                              <>
                                <SearchSelect
                                  label={`${t("core.bankrec.choose")} ${line.memo}`}
                                  placeholder={t("core.bankrec.choose")}
                                  empty={t("kit.no_results")}
                                  className="min-w-0 flex-1"
                                  value={bookId}
                                  onChange={(v) => setPicked({ ...picked, [line.id]: v })}
                                  options={options.map((o) => ({
                                    value: o.id,
                                    label: `${o.memo} · ${money.amount(o.amount)}`,
                                  }))}
                                />
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={!bookId || match.isPending}
                                  onClick={() => doMatch(line.id, bookId)}
                                  data-testid="bankrec-match"
                                >
                                  <Link2 aria-hidden />
                                  {t("core.bankrec.match")}
                                </Button>
                              </>
                            )}
                          </span>
                        </li>
                      );
                    })}
              </ul>
            </Panel>
          </>
        ) : (
          <EmptyState icon={Landmark} title={t("core.bankrec.no_bank")} />
        )}
      </QueryState>
    </Screen>
  );
}

/** Count the drawer by denomination; the difference to the expected cash is saved with a note. */
export function CashCountScreen() {
  return useShop() ? <CashDayScreen /> : <CashCount />;
}

function CashCount() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const setup = useCoreQuery("core.cashcount.setup", {});
  const save = useCoreMutation("core.cashcount.save");
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const d = setup.data;
  const qty = (den: string) => (/^\d+$/.test(counts[den] ?? "") ? (counts[den] as string) : "0");
  const bad = Object.values(counts).some((v) => v !== "" && !/^\d+$/.test(v));
  // Denominations and the expected amount are minor units of the drawer currency.
  const counted = d ? decSum(d.denominations.map((den) => decMul(den, qty(den), 0))) : "0";
  const diff = d ? decSub(counted, d.expected.minor) : "0";
  const unit = d?.expected.unit ?? baseUnit();

  return (
    <Screen title={t("core.cashcount.title")} description={t("core.cashcount.description")} wide={false}>
      <QueryState
        pending={setup.isPending}
        error={setup.error ? errorText(setup.error) : null}
        onRetry={() => setup.refetch()}
        rows={6}
      >
        {d ? (
          <>
            <Panel title={t("core.cashcount.denominations")} testId="cashcount-lines">
              <div className="grid gap-2">
                {d.denominations.map((den) => (
                  <div key={den} className="grid grid-cols-[1fr_7rem_1fr] items-center gap-3">
                    <span className="font-medium">
                      <Amount value={money.amount({ unit, minor: den })} unit={fmt.currency(unit)} />
                    </span>
                    <Input
                      aria-label={t("core.cashcount.count_of", { value: money.amount({ unit, minor: den }) })}
                      inputMode="numeric"
                      dir="ltr"
                      className="text-center"
                      value={counts[den] ?? ""}
                      aria-invalid={counts[den] && !/^\d+$/.test(counts[den] ?? "") ? true : undefined}
                      onChange={(e) => setCounts((c) => ({ ...c, [den]: foldNumberText(e.target.value) }))}
                      data-testid={`cash-den-${den}`}
                    />
                    <span className="text-end text-muted-foreground">
                      <Amount value={money.amount({ unit, minor: intStr(decMul(den, qty(den), 0)) })} />
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel>
              <dl className="grid grid-cols-2 gap-y-2 text-body">
                <dt className="text-muted-foreground">{t("core.cashcount.expected")}</dt>
                <dd className="text-end">
                  <Amount value={money.amount(d.expected)} />
                </dd>
                <dt className="text-muted-foreground">{t("core.cashcount.counted")}</dt>
                <dd className="text-end font-semibold" data-testid="cashcount-total">
                  <Amount value={money.amount({ unit, minor: intStr(counted) })} />
                </dd>
                <dt className="font-semibold">{t("core.cashcount.difference")}</dt>
                <dd
                  className={cn("text-end font-bold", decIsZero(diff) ? "text-profit" : "text-warning")}
                  data-testid="cashcount-diff"
                >
                  {diff.startsWith("-") || decIsZero(diff) ? "" : "+"}
                  <Amount value={money.amount({ unit, minor: intStr(diff) })} />
                </dd>
              </dl>
              {!decIsZero(diff) ? (
                <Textarea
                  aria-label={t("core.cashcount.note")}
                  example={t("core.example.note")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                />
              ) : null}
              <div className="flex justify-end">
                <Button
                  disabled={bad || save.isPending || decIsZero(counted)}
                  onClick={() =>
                    save.mutate(
                      { counted_minor: intStr(counted), note },
                      {
                        onSuccess: (r) => {
                          toast.add({ title: t("core.cashcount.saved_toast", { number: r.number }), type: "success" });
                          setCounts({});
                          setNote("");
                        },
                        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                      },
                    )
                  }
                  data-testid="cashcount-save"
                >
                  {t("core.common.save")}
                </Button>
              </div>
            </Panel>
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}

/** Close the business day after the checks, and close or lock past months. */
export function CloseScreen() {
  const t = useT();
  const dt = useDynamicT();
  const fmt = useFormat();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const state = useCoreQuery("core.close.get", {});
  const day = useCoreMutation("core.close.day");
  const period = useCoreMutation("core.close.period");
  const unlock = useCoreMutation("core.close.unlock");
  const d = state.data;
  const blocking = d ? d.checks.filter((c) => !c.ok).length : 0;
  const CHECK_LINK: Record<string, string> = {
    drafts: "/documents",
    cash_count: "/cash-count",
    approvals: "/inbox",
    backup: "/settings/backup",
    bank_rec: "/bank-rec",
  };

  return (
    <Screen
      title={t("core.close.title")}
      description={t("core.close.description")}
      actions={d ? <DaySheetButton date={d.business_date} /> : undefined}
    >
      <QueryState
        pending={state.isPending}
        error={state.error ? errorText(state.error) : null}
        onRetry={() => state.refetch()}
        rows={6}
      >
        {d ? (
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title={t("core.close.day_title", { date: fmt.date(d.business_date) })} testId="close-checks">
              <ul className="flex flex-col divide-y">
                {d.checks.map((c) => (
                  <li key={c.code} className="flex items-center gap-3 py-2.5">
                    {c.ok ? (
                      <CheckCircle2 aria-hidden className="size-5 text-profit" />
                    ) : (
                      <CircleAlert aria-hidden className="size-5 text-warning" />
                    )}
                    <span className="flex-1">
                      {dt(`core.close.check.${c.code}`, { count: fmt.number(String(c.count)) })}
                    </span>
                    {!c.ok && CHECK_LINK[c.code] ? (
                      <Button variant="ghost" size="sm" onClick={() => navigate({ to: CHECK_LINK[c.code] })}>
                        {t("core.close.fix")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="text-small text-muted-foreground">
                {blocking ? t("core.close.warn", { count: fmt.number(String(blocking)) }) : t("core.close.ready")}
              </p>
              {d.lock_date ? (
                <div className="flex flex-wrap items-center gap-3" data-testid="close-lock">
                  <Lock aria-hidden className="size-4 text-muted-foreground" />
                  <span className="flex-1 text-small">
                    {t("core.close.lock_info", { date: fmt.date(d.lock_date) })}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={unlock.isPending}
                    onClick={() =>
                      unlock.mutate(
                        {},
                        {
                          onSuccess: () => toast.add({ title: t("core.close.unlock_toast"), type: "success" }),
                          onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                        },
                      )
                    }
                    data-testid="close-unlock"
                  >
                    <LockOpen aria-hidden />
                    {t("core.close.unlock_action")}
                  </Button>
                </div>
              ) : null}
              <div className="flex justify-end">
                <Button
                  disabled={day.isPending}
                  variant={blocking ? "outline" : "default"}
                  onClick={() =>
                    day.mutate(
                      {},
                      {
                        onSuccess: (r) =>
                          toast.add({
                            title: t("core.close.day_toast", { date: fmt.date(r.next_date) }),
                            type: "success",
                          }),
                        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                      },
                    )
                  }
                  data-testid="close-day"
                >
                  <CalendarCheck aria-hidden />
                  {t("core.close.day_action")}
                </Button>
              </div>
            </Panel>
            <Panel title={t("core.close.periods")} testId="close-periods">
              <ul className="flex flex-col divide-y">
                {d.periods.map((p) => (
                  <li key={p.month} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className="w-32 font-medium">{fmt.month(p.month)}</span>
                    <StatusChip tone={p.status === "open" ? "info" : p.status === "closed" ? "warning" : "neutral"}>
                      {p.status === "locked" ? (
                        <Lock aria-hidden className="size-3" />
                      ) : p.status === "open" ? (
                        <LockOpen aria-hidden className="size-3" />
                      ) : null}
                      {t(`core.close.period_status.${p.status}`)}
                    </StatusChip>
                    <span className="ms-auto flex gap-2">
                      {p.status === "open" ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={period.isPending}
                          onClick={() =>
                            period.mutate(
                              { month: p.month, status: "closed" },
                              {
                                onSuccess: () =>
                                  toast.add({
                                    title: t("core.close.closed_toast", { month: fmt.month(p.month) }),
                                    type: "success",
                                  }),
                                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                              },
                            )
                          }
                        >
                          {t("core.close.close_month")}
                        </Button>
                      ) : null}
                      {p.status === "closed" ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={period.isPending}
                          onClick={() =>
                            period.mutate(
                              { month: p.month, status: "locked" },
                              {
                                onSuccess: () =>
                                  toast.add({
                                    title: t("core.close.locked_toast", { month: fmt.month(p.month) }),
                                    type: "success",
                                  }),
                                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                              },
                            )
                          }
                        >
                          <Lock aria-hidden />
                          {t("core.close.lock_month")}
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-caption text-muted-foreground">{t("core.close.lock_hint")}</p>
            </Panel>
            <YearClosePanel />
          </div>
        ) : null}
      </QueryState>
    </Screen>
  );
}

/** The year closing document: one entry moves the result into retained earnings. */
function YearClosePanel() {
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const close = useCoreMutation("core.close.year");
  const [date, setDate] = useState<string>(() => workingDate());
  const [asking, setAsking] = useState(false);

  const submit = () => {
    setAsking(false);
    close.mutate(
      { date: isoDate(date) },
      {
        onSuccess: (done) => toast.add({ title: t("core.close.year_toast", { number: done.number }), type: "success" }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <Panel title={t("core.close.year_title")} testId="close-year">
      <p className="text-small text-muted-foreground">{t("core.close.year_hint")}</p>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <TextField label={t("core.close.year_date")} type="date" value={date} onChange={setDate} required />
        <Button
          variant="outline"
          disabled={close.isPending || !date}
          onClick={() => setAsking(true)}
          data-testid="close-year-action"
        >
          <CalendarCheck aria-hidden />
          {t("core.close.year_action")}
        </Button>
      </div>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("core.close.year_action")}</DialogTitle>
            <DialogDescription>
              {date ? t("core.close.year_confirm", { date: fmt.date(isoDate(date)) }) : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>
              {t("core.common.cancel")}
            </Button>
            <Button onClick={submit} data-testid="close-year-confirm">
              {t("core.close.year_action")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
