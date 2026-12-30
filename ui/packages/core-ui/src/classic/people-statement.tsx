import type { Party, StatementLine } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Button,
  PrintPortal,
  QueryState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCompanyPrintGate } from "../print-lock";
import { docPath, docTypeKey, useCoreQuery, useErrorText, useMoney } from "../lib";
import { savePaperAsPdf } from "../report-print";
import { sliceStatement } from "../screens/statement";
import { Screen, TextField } from "../ui";
import { useYearRange } from "../years";
import { LinkButton, Missing } from "./kit";
import { TotalCard } from "./people";
import { useParty } from "./people-view";

export function ClassicStatement() {
  const { party, query } = useParty();
  return party ? <Statement key={party.id} party={party} /> : <Missing query={query} back="/contacts" />;
}

function Statement({ party }: { party: Party }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const askPrint = useCompanyPrintGate();
  const year = useYearRange();
  const company = useCoreQuery("core.system.hello", {}).data?.company_name ?? "";
  const [unit, setUnit] = useState("");
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null);
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);
  const [printing, setPrinting] = useState(false);
  const found = useCoreQuery("core.party.statement", { id: party.id, ...(unit ? { unit } : {}) });
  const statement = found.data;

  // the active fiscal year until a range is applied
  const start = { from: year?.from ?? "", to: year?.to ?? "" };
  const range = applied ?? start;
  const fields = draft ?? range;
  const view = statement ? sliceStatement(statement, range.from, range.to) : null;
  const closing = view ? (view.lines.at(-1)?.balance ?? view.opening) : null;
  const units = statement?.units ?? [];

  const print = () =>
    askPrint(() => {
      setPrinting(true);
      // the sheet has to be on the page before the print window reads it
      requestAnimationFrame(() => {
        window.addEventListener("afterprint", () => setPrinting(false), { once: true });
        savePaperAsPdf(`statement-${party.code}`);
      });
    });

  const amount = (l: StatementLine["debit"]) => (BigInt(l.minor) > 0n ? money.amount(l) : "-");
  const table = view ? (
    view.lines.length ? (
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table data-testid="statement-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t("core.classic.date")}</TableHead>
              <TableHead>{t("core.classic.people.line")}</TableHead>
              <TableHead>{t("core.classic.number")}</TableHead>
              <TableHead className="text-end">{t("core.classic.people.debit")}</TableHead>
              <TableHead className="text-end">{t("core.classic.people.credit")}</TableHead>
              <TableHead className="text-end">{t("core.classic.people.balance")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.lines.map((l, n) => {
              const path = docPath({ type: l.doc_type, id: l.doc_id });
              return (
                <TableRow key={`${l.doc_no}-${n}`}>
                  <TableCell>{fmt.date(l.date)}</TableCell>
                  <TableCell>{t(docTypeKey(l.doc_type))}</TableCell>
                  <TableCell>
                    {path ? (
                      <Link to={path as "/"} className="underline">
                        <bdi dir="ltr">{l.doc_no}</bdi>
                      </Link>
                    ) : (
                      <bdi dir="ltr">{l.doc_no}</bdi>
                    )}
                  </TableCell>
                  <TableCell className="text-end tabular-nums text-loss">{amount(l.debit)}</TableCell>
                  <TableCell className="text-end tabular-nums text-info">{amount(l.credit)}</TableCell>
                  <TableCell className="text-end font-medium tabular-nums">{money.amount(l.balance)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    ) : (
      <p className="rounded-xl border bg-card p-8 text-center text-muted-foreground">
        {t("core.classic.people.no_lines")}
      </p>
    )
  ) : null;
  const cards =
    view && closing ? (
      <div className="grid gap-4 md:grid-cols-4">
        <TotalCard label={t("core.classic.people.opening")} amounts={[fmt.money(view.opening)]} />
        <TotalCard label={t("core.classic.people.total_debit")} amounts={[fmt.money(view.debit)]} />
        <TotalCard label={t("core.classic.people.total_credit")} amounts={[fmt.money(view.credit)]} />
        <TotalCard label={t("core.classic.people.closing")} amounts={[fmt.money(closing)]} />
      </div>
    ) : null;

  return (
    <Screen
      title={t("core.classic.people.statement_title")}
      description={
        <>
          <bdi>{party.name}</bdi> — <CompanyName name={company} />
        </>
      }
      actions={
        <>
          <Button onClick={print} disabled={!view}>
            {t("core.classic.people.pdf")}
          </Button>
          <LinkButton to={`/contacts/${party.id}`}>{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-statement"
    >
      {units.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {units.map((u) => (
            <Button
              key={u}
              variant={statement?.opening.unit === u ? "default" : "outline"}
              aria-pressed={statement?.opening.unit === u}
              onClick={() => setUnit(u)}
            >
              {fmt.currency(u)}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4">
        <TextField
          type="date"
          noExample
          label={t("core.classic.from")}
          value={fields.from}
          onChange={(from) => setDraft({ ...fields, from })}
          className="w-72"
        />
        <TextField
          type="date"
          noExample
          label={t("core.classic.to")}
          value={fields.to}
          onChange={(to) => setDraft({ ...fields, to })}
          className="w-72"
        />
        <Button onClick={() => setApplied(fields)}>{t("core.classic.people.apply_range")}</Button>
        <Button
          variant="outline"
          onClick={() => {
            setDraft(null);
            setApplied(null);
          }}
        >
          {t("core.classic.people.clear_filter")}
        </Button>
      </div>
      <QueryState pending={found.isPending} error={found.error ? errorText(found.error) : null}>
        {cards}
        {table}
      </QueryState>
      {printing ? (
        <PrintPortal>
          <h1 className="text-h2 font-bold">{t("core.classic.people.statement_title")}</h1>
          <p className="mb-3">
            <bdi>{party.name}</bdi> — <CompanyName name={company} />
          </p>
          {cards}
          {table}
        </PrintPortal>
      ) : null}
    </Screen>
  );
}

function CompanyName({ name }: { name: string }) {
  const t = useT();
  return <>{t("core.classic.account_line", { name })}</>;
}
