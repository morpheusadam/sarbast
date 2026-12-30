import { useYearName, useYearRange } from "../years";
import { intStr, type Money, type PartyStatement, type StatementLine } from "@sarbast/client-core";
import { useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  downloadCsv,
  PrintPortal,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@sarbast/ui-kit";
import { useModules } from "@sarbast/sdk";
import { useNavigate } from "@tanstack/react-router";
import { Download, FileText, Printer } from "lucide-react";
import { type KeyboardEvent, useEffect, useState } from "react";
import { useCompanyPrintGate } from "../print-lock";
import { docPath, docTypeKey, periodStart, workingDate, useCoreQuery, useMoney } from "../lib";
import { useShop } from "../shop";
import { TextField } from "../ui";
import { StatementShare } from "./statement-share";

const PAGE_STYLE = "@page { size: A4; margin: 12mm; }";

type PeriodChoice = "all" | "month" | "year" | "custom";

const CHOICES: readonly PeriodChoice[] = ["all", "month", "year", "custom"];

interface Slice {
  opening: Money;
  lines: StatementLine[];
  debit: Money;
  credit: Money;
}

/** Narrows a full statement to a date range; the opening balance carries everything before it. */
export function sliceStatement(st: PartyStatement, from: string, to: string): Slice {
  const unit = st.opening.unit;
  const before = from ? st.lines.filter((l) => l.date < from) : [];
  const lines = st.lines.filter((l) => (!from || l.date >= from) && (!to || l.date <= to));
  const sum = (pick: (l: StatementLine) => Money): Money => ({
    unit,
    minor: intStr(lines.reduce((total, l) => total + BigInt(pick(l).minor), 0n)),
  });
  return {
    opening: before.at(-1)?.balance ?? st.opening,
    lines,
    debit: sum((l) => l.debit),
    credit: sum((l) => l.credit),
  };
}

/** The statement tab: period, print, Excel and the running-balance table. */
export function StatementTab({
  statement,
  units = [],
  onUnit,
}: {
  statement: PartyStatement;
  /** Every unit the statement can run in (base first); the switcher shows when there are two or more. */
  units?: string[];
  onUnit?: (unit: string) => void;
}) {
  const modules = useModules();
  const extraPanels = modules.enabled.flatMap((m) => m.statementPanels ?? []);
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const company = useCoreQuery("core.settings.get", {}).data?.company;
  const askPrint = useCompanyPrintGate();
  // the shop starts on the fiscal year being looked at, with what was owed before it carried in
  const year = useYearRange();
  const yearName = useYearName();
  const [pick, setPeriod] = useState<PeriodChoice | null>(null);
  const period: PeriodChoice = pick ?? (year ? "year" : "all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [printing, setPrinting] = useState(false);
  const fileName = `statement-${statement.party.code}-${workingDate()}`;

  // The sheet is mounted first, then printed; it is dropped when the dialog closes.
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    // "Save as PDF" takes the file name from the page title
    const title = document.title;
    document.title = fileName;
    window.print();
    return () => {
      document.title = title;
      window.removeEventListener("afterprint", done);
    };
  }, [printing, fileName]);

  const fiscal = period === "year" ? year : null;
  const from =
    period === "custom"
      ? custom.from
      : fiscal
        ? fiscal.from
        : period === "all"
          ? ""
          : periodStart(workingDate(), period, locale);
  const to = period === "custom" ? custom.to : (fiscal?.to ?? "");
  const shop = useShop();
  const sliced = sliceStatement(statement, from, to);
  const view = { ...sliced, closing: sliced.lines.at(-1)?.balance ?? sliced.opening };
  const unit = fmt.currency(statement.opening.unit);
  const range = (all: string) => {
    if (from) return `${fmt.date(from)} – ${fmt.date(to || workingDate())}`;
    return to ? `${t("core.report.to")} ${fmt.date(to)}` : all;
  };
  const label: Record<PeriodChoice, string> = {
    all: t("core.contact.period_all"),
    month: t("core.period.month"),
    year: year ? t("core.years.option", { year: yearName(year) }) : t("core.period.year"),
    custom: t("core.contact.period_custom"),
  };

  const exportCsv = () => {
    const rows = [
      [
        t("core.invoice.date"),
        t("core.invoice.number"),
        t("core.journal.memo"),
        t("core.contact.filter.owes_us"),
        t("core.contact.filter.we_owe"),
        t("core.contact.balance"),
      ],
      [from, "", t("core.contact.opening"), "", "", view.opening.minor],
      ...view.lines.map((l) => [
        l.date,
        l.doc_no,
        t(docTypeKey(l.doc_type)),
        l.debit.minor,
        l.credit.minor,
        l.balance.minor,
      ]),
      ["", "", t("core.report.col.total"), view.debit.minor, view.credit.minor, ""],
    ];
    downloadCsv(`statement-${statement.party.code}`, rows);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <fieldset className="flex flex-wrap gap-1">
          <legend className="sr-only">{t("core.contact.period")}</legend>
          {CHOICES.map((c) => (
            <Button
              key={c}
              size="sm"
              variant={period === c ? "secondary" : "ghost"}
              aria-pressed={period === c}
              onClick={() => setPeriod(c)}
            >
              {label[c]}
            </Button>
          ))}
        </fieldset>
        {units.length > 1 && onUnit ? (
          <fieldset className="flex flex-wrap gap-1" data-testid="statement-units">
            <legend className="sr-only">{t("core.contact.statement_unit")}</legend>
            {units.map((u) => (
              <Button
                key={u}
                size="sm"
                variant={statement.opening.unit === u ? "secondary" : "ghost"}
                aria-pressed={statement.opening.unit === u}
                onClick={() => onUnit(u)}
              >
                {fmt.currency(u)}
              </Button>
            ))}
          </fieldset>
        ) : null}
        {period === "custom" ? (
          <>
            <TextField
              type="date"
              label={t("core.report.from")}
              value={custom.from}
              onChange={(v) => setCustom((s) => ({ ...s, from: v }))}
              className="w-60"
            />
            <TextField
              type="date"
              label={t("core.report.to")}
              value={custom.to}
              onChange={(v) => setCustom((s) => ({ ...s, to: v }))}
              className="w-60"
            />
          </>
        ) : null}
        <div className="ms-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={() => askPrint(() => setPrinting(true))}>
            <Printer aria-hidden />
            {t("core.contact.statement_print")}
          </Button>
          <Button size="sm" variant="outline" onClick={exportCsv} data-testid="statement-csv">
            <Download aria-hidden />
            {t("core.report.export_csv")}
          </Button>
        </div>
      </div>

      {statement.lines.length === 0 ? (
        <p className="flex items-center gap-2 py-6 text-muted-foreground">
          <FileText aria-hidden className="size-4" />
          {t("core.contact.statement_empty")}
        </p>
      ) : (
        <StatementTable view={view} unit={unit} closing={shop ? view.closing : undefined} stacked={shop} />
      )}
      {shop ? (
        <StatementShare
          statement={statement}
          view={view}
          company={company?.name ?? ""}
          period={range(label.all)}
          to={to}
        />
      ) : null}
      {extraPanels.map((P, i) => (
        <P key={i} partyId={statement.party.id} />
      ))}

      {printing ? (
        <PrintPortal>
          <style>{PAGE_STYLE}</style>
          <div className="mb-3">
            <h1 className="text-h2 font-bold">{company?.name}</h1>
            <p>
              {t("core.contact.statement")}: <bdi>{statement.party.name}</bdi>
            </p>
            <p className="text-small">{range(label.all)}</p>
          </div>
          <StatementTable view={view} unit={unit} closing={shop ? view.closing : undefined} />
        </PrintPortal>
      ) : null}
    </div>
  );
}

/** Opening balance first, totals last; a row opens its document. */
function StatementTable({
  view,
  unit,
  closing,
  stacked,
}: {
  view: Slice;
  unit: string;
  closing?: Money;
  /** On a phone, rows one under another so no amount hides off the side. */
  stacked?: boolean;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const heading = (text: string) => `${text} (${unit})`;

  const onKey = (e: KeyboardEvent<HTMLTableRowElement>, path: string | null) => {
    if (e.key === "Enter" && path) navigate({ to: path });
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const next = e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
    if (next instanceof HTMLElement && next.tabIndex === 0) {
      e.preventDefault();
      next.focus();
    }
  };

  const line = (text: string, value: Money) => (
    <p className="flex justify-between gap-3 p-3 font-semibold">
      <span>{heading(text)}</span>
      <Amount value={money.amount(value)} />
    </p>
  );

  const table = (
    <div className={stacked ? "hidden overflow-x-auto md:block" : "overflow-x-auto"}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("core.invoice.date")}</TableHead>
            <TableHead>{t("core.invoice.number")}</TableHead>
            <TableHead>{t("core.journal.memo")}</TableHead>
            <TableHead className="text-end">{heading(t("core.contact.filter.owes_us"))}</TableHead>
            <TableHead className="text-end">{heading(t("core.contact.filter.we_owe"))}</TableHead>
            <TableHead className="text-end">{heading(t("core.contact.balance"))}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow className="text-muted-foreground">
            <TableCell colSpan={5}>{t(closing ? "core.people.opening" : "core.contact.opening")}</TableCell>
            <TableCell className="text-end">
              <Amount value={money.amount(view.opening)} />
            </TableCell>
          </TableRow>
          {view.lines.map((l, n) => {
            const path = docPath({ type: l.doc_type, id: l.doc_id });
            return (
              <TableRow
                key={`${l.doc_no}-${n}`}
                data-statement-row
                tabIndex={0}
                onClick={path ? () => navigate({ to: path }) : undefined}
                onKeyDown={(e) => onKey(e, path)}
                className={`focus-visible:bg-muted focus-visible:outline-none ${path ? "cursor-pointer" : ""}`}
              >
                <TableCell>{fmt.date(l.date)}</TableCell>
                <TableCell>
                  <bdi dir="ltr" className={path ? "text-brand-text" : undefined}>
                    {l.doc_no}
                  </bdi>
                </TableCell>
                <TableCell>{t(docTypeKey(l.doc_type))}</TableCell>
                <TableCell className="text-end">
                  {l.debit.minor !== "0" ? <Amount value={money.amount(l.debit)} tone="debit" /> : null}
                </TableCell>
                <TableCell className="text-end">
                  {l.credit.minor !== "0" ? <Amount value={money.amount(l.credit)} tone="credit" /> : null}
                </TableCell>
                <TableCell className="text-end">
                  <Amount value={money.amount(l.balance)} className="font-medium" />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        <TableFooter>
          <TableRow className="font-semibold">
            <TableCell colSpan={3}>{t("core.report.col.total")}</TableCell>
            <TableCell className="text-end">
              <Amount value={money.amount(view.debit)} />
            </TableCell>
            <TableCell className="text-end">
              <Amount value={money.amount(view.credit)} />
            </TableCell>
            <TableCell />
          </TableRow>
          {closing ? (
            <TableRow className="font-bold" data-testid="statement-closing">
              <TableCell colSpan={5}>{t("core.people.closing")}</TableCell>
              <TableCell className="text-end">
                <Amount value={money.amount(closing)} />
              </TableCell>
            </TableRow>
          ) : null}
        </TableFooter>
      </Table>
    </div>
  );
  if (!stacked) return table;
  return (
    <>
      {table}
      <ul className="divide-y rounded-xl border md:hidden" data-testid="statement-stacked">
        <li>{line(t("core.people.opening"), view.opening)}</li>
        {view.lines.map((l, n) => {
          const path = docPath({ type: l.doc_type, id: l.doc_id });
          const debit = l.debit.minor !== "0";
          const body = (
            <>
              <span className="flex justify-between gap-3">
                <span>
                  {t(docTypeKey(l.doc_type))} <bdi dir="ltr">{l.doc_no}</bdi>
                </span>
                <span className="flex gap-1">
                  {t(debit ? "core.contact.filter.owes_us" : "core.contact.filter.we_owe")}
                  <Amount value={money.amount(debit ? l.debit : l.credit)} tone={debit ? "debit" : "credit"} />
                </span>
              </span>
              <span className="flex justify-between gap-3 text-caption text-muted-foreground">
                <span>{fmt.date(l.date)}</span>
                <span className="flex gap-1">
                  {t("core.contact.balance")}
                  <Amount value={money.amount(l.balance)} />
                </span>
              </span>
            </>
          );
          return (
            <li key={`${l.doc_no}-${n}`}>
              {path ? (
                <button
                  type="button"
                  className="flex w-full flex-col p-3 text-start"
                  onClick={() => navigate({ to: path })}
                >
                  {body}
                </button>
              ) : (
                <div className="flex flex-col p-3">{body}</div>
              )}
            </li>
          );
        })}
        {closing ? <li data-testid="statement-closing-phone">{line(t("core.people.closing"), closing)}</li> : null}
      </ul>
    </>
  );
}
