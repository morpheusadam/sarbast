import {
  type BankLine,
  type Cheque,
  type ChequeStatus,
  decIsZero,
  decMul,
  decSub,
  decSum,
  intStr,
  type Money,
} from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  cn,
  type DataColumn,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  QueryState,
  StatCard,
  StatusChip,
  Textarea,
  type Tone,
  useToast,
} from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { CalendarCheck, CheckCircle2, CircleAlert, Link2, Lock, LockOpen, MoreHorizontal, Unlink } from "lucide-react";
import { useState } from "react";
import { addDaysIso, todayIso, useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useMoney } from "../lib";
import { Panel, Screen, SelectField } from "../ui";

const CHEQUE_TONE: Record<ChequeStatus, Tone> = {
  on_hand: "info",
  deposited: "warning",
  cleared: "profit",
  bounced: "loss",
  issued: "info",
  paid: "profit",
};

/** Next statuses a cheque may move to. */
const CHEQUE_NEXT: Record<ChequeStatus, ChequeStatus[]> = {
  on_hand: ["deposited"],
  deposited: ["cleared", "bounced"],
  cleared: [],
  bounced: ["on_hand"],
  issued: ["paid"],
  paid: [],
};

const iqd = (minor: string): Money => ({ unit: "IQD", minor: intStr(minor) });

/** Received and issued cheques with due dates and status changes. */
export function ChequesScreen() {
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
  const open = (c: Cheque) => CHEQUE_NEXT[c.status].length > 0;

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
    { id: "party", header: t("core.money.party"), cell: (r) => r.party_name, sortValue: (r) => r.party_name },
    { id: "bank", header: t("core.cheque.bank"), cell: (r) => r.bank, hideable: true },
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
        CHEQUE_NEXT[r.status].length ? (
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
    <Screen title={t("core.cheque.title")} description={t("core.cheque.description")}>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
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
        <DataTable
          testId="cheque-table"
          caption={t("core.cheque.title")}
          columns={columns}
          rows={rows}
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
    </Screen>
  );
}

function BankSide({
  title,
  lines,
  selected,
  onSelect,
  testId,
}: {
  title: string;
  lines: BankLine[];
  selected: string | null;
  onSelect: (id: string) => void;
  testId: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  return (
    <Panel title={title} testId={testId}>
      <ul className="flex flex-col gap-1.5">
        {lines.map((l) => (
          <li key={l.id}>
            <button
              type="button"
              disabled={!!l.match_id}
              aria-pressed={selected === l.id}
              onClick={() => onSelect(l.id)}
              className={cn(
                "flex min-h-touch w-full items-center gap-3 rounded-lg border px-3 py-2 text-start text-small transition-colors focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none",
                l.match_id ? "border-dashed bg-muted/40 text-muted-foreground" : "hover:bg-accent/60",
                selected === l.id && "border-primary bg-primary/5",
              )}
            >
              <span className="w-24 shrink-0">{fmt.date(l.date)}</span>
              <bdi dir="auto" className="min-w-0 flex-1 truncate">
                {l.memo}
              </bdi>
              {l.match_id ? <Link2 aria-label={t("core.bankrec.matched")} className="size-4 text-profit" /> : null}
              <Amount value={money.amount(l.amount)} tone={l.amount.minor.startsWith("-") ? "credit" : "debit"} />
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Bank reconciliation: pick a statement line and a book line, then match; unmatch from the statement side. */
export function BankRecScreen() {
  const t = useT();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.money.accounts", {});
  const banks = (accounts.data ?? []).filter((a) => a.kind === "bank");
  const [account, setAccount] = useState("");
  const accountId = account || banks[0]?.id || "";
  const rec = useCoreQuery("core.bankrec.get", { account_id: accountId }, !!accountId);
  const match = useCoreMutation("core.bankrec.match");
  const [stmt, setStmt] = useState<string | null>(null);
  const [book, setBook] = useState<string | null>(null);
  const d = rec.data;
  const diff = d ? decSub(d.statement_balance.minor, d.book_balance.minor) : "0";
  const unmatched = d ? d.statement.filter((l) => !l.match_id).length : 0;

  const doMatch = (statementId: string, bookId: string | null) =>
    match.mutate(
      { statement_id: statementId, book_id: bookId },
      {
        onSuccess: () => {
          toast.add({
            title: t(bookId ? "core.bankrec.matched_toast" : "core.bankrec.unmatched_toast"),
            type: "success",
          });
          setStmt(null);
          setBook(null);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  return (
    <Screen
      title={t("core.bankrec.title")}
      description={t("core.bankrec.description")}
      actions={
        <Button
          disabled={!stmt || !book || match.isPending}
          onClick={() => stmt && book && doMatch(stmt, book)}
          data-testid="bankrec-match"
        >
          <Link2 aria-hidden />
          {t("core.bankrec.match")}
        </Button>
      }
    >
      <div className="w-full md:w-80">
        <SelectField
          label={t("core.money.account")}
          value={accountId}
          onChange={setAccount}
          options={banks.map((b) => ({ value: b.id, label: b.name }))}
        />
      </div>
      <QueryState
        pending={accounts.isPending || rec.isPending}
        error={rec.error ? errorText(rec.error) : null}
        onRetry={() => rec.refetch()}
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
            <div className="grid gap-4 xl:grid-cols-2">
              <BankSide
                title={t("core.bankrec.statement")}
                lines={d.statement}
                selected={stmt}
                onSelect={setStmt}
                testId="bankrec-statement"
              />
              <BankSide
                title={t("core.bankrec.book")}
                lines={d.book}
                selected={book}
                onSelect={setBook}
                testId="bankrec-book"
              />
            </div>
            {d.statement.some((l) => l.match_id) ? (
              <Panel title={t("core.bankrec.matched_title")}>
                <ul className="flex flex-col gap-1">
                  {d.statement
                    .filter((l) => l.match_id)
                    .map((l) => (
                      <li key={l.id} className="flex items-center justify-between gap-2 text-small">
                        <bdi dir="auto">{l.memo}</bdi>
                        <Button variant="ghost" size="sm" onClick={() => doMatch(l.id, null)}>
                          <Unlink aria-hidden />
                          {t("core.bankrec.unmatch")}
                        </Button>
                      </li>
                    ))}
                </ul>
              </Panel>
            ) : null}
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}

/** Count the drawer by denomination; the difference to the expected cash is saved with a note. */
export function CashCountScreen() {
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
  const unit = d?.expected.unit ?? "IQD";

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
                      onChange={(e) => setCounts((c) => ({ ...c, [den]: e.target.value }))}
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
                  placeholder={t("core.cashcount.note")}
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
    <Screen title={t("core.close.title")} description={t("core.close.description")}>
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
          </div>
        ) : null}
      </QueryState>
    </Screen>
  );
}
