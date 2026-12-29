import type { DebtRow, FollowUp, IsoDate, Money } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  PrintPortal,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
  useToast,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { ArrowRight, CalendarClock, MessageSquare, Phone, Printer, Server } from "lucide-react";
import { useEffect, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { useCompanyPrintGate } from "../print-lock";
import { ShareItems } from "../share-menu";
import { Screen, TextField } from "../ui";
import { MessageDialog } from "./messages";
import { Pager } from "./people-list";

function BackToPeople() {
  const t = useT();
  return (
    <Button variant="ghost" size="sm" className="self-start" render={<Link to="/contacts" />}>
      <ArrowRight aria-hidden className="ltr:rotate-180" />
      {t("core.contact.title")}
    </Button>
  );
}

function DebtTable({ title, rows, total }: { title: string; rows: readonly DebtRow[]; total: Money }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t("core.people.nothing")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card print:border-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("core.contact.name")}</TableHead>
                <TableHead className="max-md:hidden print:table-cell">{t("core.contact.phone")}</TableHead>
                <TableHead className="text-end">{t("core.people.amount")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.party_id}>
                  <TableCell>
                    <Link to={`/contacts/${r.party_id}`} className="underline-offset-4 hover:underline">
                      {r.name}
                    </Link>
                  </TableCell>
                  <TableCell className="max-md:hidden print:table-cell">
                    <bdi dir="ltr">{r.phone}</bdi>
                  </TableCell>
                  <TableCell className="text-end">
                    <Amount value={money.amount(r.amount)} unit={fmt.currency(r.amount.unit)} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>{t("core.people.sum")}</TableCell>
                <TableCell className="max-md:hidden print:table-cell" />
                <TableCell className="text-end font-bold">
                  <Amount value={money.amount(total)} unit={fmt.currency(total.unit)} />
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}
    </section>
  );
}

/** Who owes us and whom we owe on a day, one block per currency. */
export function DebtsScreen() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const askPrint = useCompanyPrintGate();
  const company = useCoreQuery("core.settings.get", {}).data?.company;
  const [asOf, setAsOf] = useState<string>(workingDate());
  const [printing, setPrinting] = useState(false);
  const report = useCoreQuery("core.party.debts", { as_of: (asOf || workingDate()) as IsoDate });

  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);

  const units = report.data?.units ?? [];
  const body = units.map((u) => (
    <div key={u.unit} className="flex flex-col gap-3" data-testid={`debts-${u.unit}`}>
      <h2 className="text-h2 font-bold">{fmt.currency(u.unit)}</h2>
      <div className="grid gap-4 xl:grid-cols-2">
        <DebtTable title={t("core.people.tab.owes_us")} rows={u.owes_us} total={u.owes_us_total} />
        <DebtTable title={t("core.people.tab.we_owe")} rows={u.we_owe} total={u.we_owe_total} />
      </div>
    </div>
  ));

  return (
    <Screen
      title={t("core.people.debts.title")}
      description={t("core.people.debts.description")}
      leading={<BackToPeople />}
      testId="debts-screen"
      actions={
        <Button variant="outline" disabled={!units.length} onClick={() => askPrint(() => setPrinting(true))}>
          <Printer aria-hidden />
          {t("core.contact.statement_print")}
        </Button>
      }
    >
      <TextField type="date" label={t("core.people.as_of")} value={asOf} onChange={setAsOf} className="max-w-60" />
      <QueryState
        pending={report.isPending}
        error={report.error ? errorText(report.error) : null}
        onRetry={() => report.refetch()}
        rows={6}
      >
        {units.length ? (
          <div className="flex flex-col gap-6">{body}</div>
        ) : (
          <p className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
            {t("core.people.debts.none")}
          </p>
        )}
      </QueryState>
      {printing ? (
        <PrintPortal>
          <style>{PAGE_STYLE}</style>
          <h1 className="text-h2 font-bold">{company?.name}</h1>
          <p className="mb-3">
            {t("core.people.debts.title")} · {fmt.date(asOf || workingDate())}
          </p>
          <div className="flex flex-col gap-4">{body}</div>
        </PrintPortal>
      ) : null}
    </Screen>
  );
}

/** The message dialog needs the whole person. */
function MessageTo({ id, balance, onClose }: { id: string; balance: string; onClose: () => void }) {
  const party = useCoreQuery("core.party.statement", { id }).data?.party;
  return party ? <MessageDialog party={party} balance={balance} onClose={onClose} /> : null;
}

function FollowRow({ row }: { row: FollowUp }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const add = useCoreMutation("core.party.add_call");
  const [promise, setPromise] = useState("");
  const [writing, setWriting] = useState(false);
  const [promising, setPromising] = useState(false);
  const company = useCoreQuery("core.settings.get", {}).data?.company;
  const balance = money.full(row.balance);
  const text = t("core.people.remind_text", { name: row.name, balance, company: company?.name ?? "" });
  const due = row.promised_on !== null && row.promised_on <= workingDate();

  const save = () =>
    add.mutate(
      {
        id: row.party_id,
        date: workingDate() as IsoDate,
        request: t("core.people.promise_request"),
        result: t("core.people.promise_result", { date: fmt.date(promise) }),
        promised_on: promise as IsoDate,
      },
      {
        onSuccess: () => {
          setPromise("");
          setPromising(false);
          toast.add({ title: t("core.people.promise_saved"), type: "success" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  return (
    <li className="flex flex-col gap-3 p-4" data-testid="follow-row">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Link to={`/contacts/${row.party_id}`} className="truncate font-semibold hover:underline">
            {row.name}
          </Link>
          <span className="flex flex-wrap gap-2 text-caption">
            {row.days_late !== null ? (
              <StatusChip tone="warning">{t("core.people.days_late", { days: fmt.number(row.days_late) })}</StatusChip>
            ) : null}
            {row.later_than_usual && row.usual_days ? (
              <StatusChip tone="loss">
                {t("core.people.later_than_usual", { days: fmt.number(row.usual_days) })}
              </StatusChip>
            ) : null}
            {row.promised_on ? (
              <StatusChip tone={due ? "loss" : "info"}>
                {t("core.people.promised_on", { date: fmt.date(row.promised_on) })}
              </StatusChip>
            ) : null}
          </span>
        </div>
        <div className="text-end">
          <p className="text-caption text-muted-foreground">{t("core.people.overdue")}</p>
          <p className="font-bold">
            <Amount value={money.amount(row.overdue)} unit={fmt.currency(row.overdue.unit)} tone="debit" />
          </p>
          <p className="text-caption text-muted-foreground">{t("core.people.of_balance", { balance })}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {row.phone ? (
          <Button
            variant="outline"
            className="h-11"
            render={
              <a href={`tel:${row.phone}`}>
                <Phone aria-hidden />
                {t("core.people.call_short")}
              </a>
            }
          />
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" className="h-11" data-testid="remind" />}>
            <MessageSquare aria-hidden />
            {t("core.people.remind")}
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <ShareItems phone={row.phone} text={text} />
            <DropdownMenuItem className="min-h-11" onClick={() => setWriting(true)}>
              <Server aria-hidden />
              {t("core.people.message")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {promising ? (
          <>
            <TextField type="date" noExample label={t("core.people.promise")} value={promise} onChange={setPromise} />
            <Button className="h-11" disabled={!promise || add.isPending} onClick={save}>
              {t("core.people.promise_save")}
            </Button>
          </>
        ) : (
          <Button variant="outline" className="h-11" onClick={() => setPromising(true)} data-testid="promise-add">
            <CalendarClock aria-hidden />
            {t("core.people.promise_add")}
          </Button>
        )}
      </div>
      {writing ? <MessageTo id={row.party_id} balance={balance} onClose={() => setWriting(false)} /> : null}
    </li>
  );
}

const PAGE_STYLE = "@page { size: A4; margin: 12mm; }";
const PAGE = 25;
const ORDERS = ["amount", "days"] as const;

/** Overdue debts to chase, promises that fell due first. */
export function FollowUpsScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const [sort, setSort] = useState<(typeof ORDERS)[number]>("amount");
  const [page, setPage] = useState(0);
  const list = useCoreQuery("core.party.followups", { sort, limit: PAGE, offset: page * PAGE });
  const data = list.data;

  return (
    <Screen
      title={t("core.people.follow.title")}
      description={t("core.people.follow.description")}
      leading={<BackToPeople />}
      testId="follow-screen"
    >
      {data?.overdue.length ? (
        <p className="flex flex-wrap items-baseline gap-x-5 rounded-xl border bg-card p-4">
          <span className="text-muted-foreground">{t("core.people.overdue")}</span>
          {data.overdue.map((m) => (
            <span key={m.unit} className="font-bold">
              <Amount value={money.amount(m)} unit={fmt.currency(m.unit)} />
            </span>
          ))}
        </p>
      ) : null}
      <ToggleGroup
        aria-label={t("core.people.sort")}
        value={[sort]}
        onValueChange={(v) => {
          const next = v.at(-1) as typeof sort | undefined;
          if (next) {
            setSort(next);
            setPage(0);
          }
        }}
      >
        {ORDERS.map((o) => (
          <ToggleGroupItem key={o} value={o} className="min-h-11 px-3">
            {t(`core.people.follow.by_${o}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={6}
      >
        {data?.rows.length ? (
          <>
            <ul className="divide-y rounded-xl border bg-card">
              {data.rows.map((r) => (
                <FollowRow key={`${r.party_id}-${r.overdue.unit}`} row={r} />
              ))}
            </ul>
            <Pager page={page} total={data.total} size={PAGE} onPage={setPage} />
          </>
        ) : (
          <p className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
            {t("core.people.follow.none")}
          </p>
        )}
      </QueryState>
    </Screen>
  );
}
