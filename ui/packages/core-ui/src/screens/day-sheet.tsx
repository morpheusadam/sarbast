import type { IsoDate, Money, ReportCell, ReportResult } from "@sarbast/client-core";
import { isMessageKey, useFormat, useT } from "@sarbast/i18n";
import {
  Button,
  PrintPortal,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@sarbast/ui-kit";
import { Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { useCoreQuery, useDynamicT, useMoney } from "../lib";
import { useCompanyPrintGate } from "../print-lock";

const PAGE_TALL = "@page { size: A4 portrait; margin: 12mm; }";

function isMoney(cell: ReportCell | undefined): cell is Money {
  return typeof cell === "object" && cell !== null && "minor" in cell;
}

function ReportTable({ data }: { data: ReportResult }) {
  const dt = useDynamicT();
  const money = useMoney();
  const fmt = useFormat();
  const show = (cell: ReportCell | undefined, kind: string): string => {
    if (cell === undefined) return "";
    if (isMoney(cell)) return money.amount(cell);
    return kind === "date" ? fmt.date(cell) : cell;
  };
  const head = (label: string) => {
    const key = `core.report.col.${label}`;
    return isMessageKey(key) ? dt(key) : label;
  };
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {data.columns.map((c) => (
            <TableHead key={c.key}>{head(c.label)}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: report rows have no id
          <TableRow key={i}>
            {data.columns.map((c) => (
              <TableCell key={c.key}>{show(r[c.key], c.kind)}</TableCell>
            ))}
          </TableRow>
        ))}
        {data.totals ? (
          <TableRow className="font-semibold">
            {data.columns.map((c) => (
              <TableCell key={c.key}>{show(data.totals?.[c.key], c.kind)}</TableCell>
            ))}
          </TableRow>
        ) : null}
      </TableBody>
    </Table>
  );
}

/** The end-of-day page: daybook, cash-box status and balances for one business date. */
export function DaySheetView({ date }: { date: IsoDate }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const daybook = useCoreQuery("core.report.run", { id: "daybook", from: date, to: date });
  const balances = useCoreQuery("core.report.run", { id: "bank_accounts", from: date, to: date });
  const cash = useCoreQuery("core.cashcount.setup", {});
  const empty = (d: ReportResult | undefined) => !d || d.rows.length === 0;
  return (
    <div data-testid="day-sheet">
      <h1 className="text-h2 font-bold">{t("core.daysheet.title", { date: fmt.date(date) })}</h1>
      <section className="mt-4" data-testid="day-sheet-daybook">
        <h2 className="text-h3 font-semibold">{t("core.daysheet.daybook")}</h2>
        {daybook.data && !empty(daybook.data) ? (
          <ReportTable data={daybook.data} />
        ) : (
          <p className="text-small">{t("core.daysheet.empty")}</p>
        )}
      </section>
      <section className="mt-4" data-testid="day-sheet-cash">
        <h2 className="text-h3 font-semibold">{t("core.daysheet.cashbox")}</h2>
        {cash.data ? (
          <p>
            {t("core.daysheet.cash_expected")}: <span data-testid="day-sheet-cash-expected">{money.amount(cash.data.expected)}</span>
          </p>
        ) : (
          <p className="text-small">{t("core.daysheet.empty")}</p>
        )}
      </section>
      <section className="mt-4" data-testid="day-sheet-balances">
        <h2 className="text-h3 font-semibold">{t("core.daysheet.balances")}</h2>
        {balances.data && !empty(balances.data) ? (
          <ReportTable data={balances.data} />
        ) : (
          <p className="text-small">{t("core.daysheet.empty")}</p>
        )}
      </section>
    </div>
  );
}

/** Button that prints the end-of-day page through the company print gate. */
export function DaySheetButton({ date }: { date: IsoDate }) {
  const t = useT();
  const askPrint = useCompanyPrintGate();
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    // Let the sheet fetch and render before the print dialog opens.
    const timer = window.setTimeout(() => window.print(), 400);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", done);
    };
  }, [printing]);
  return (
    <>
      <Button variant="outline" onClick={() => askPrint(() => setPrinting(true))} data-testid="day-sheet-print">
        <Printer aria-hidden />
        {t("core.daysheet.print")}
      </Button>
      {printing ? (
        <PrintPortal>
          <style>{PAGE_TALL}</style>
          <DaySheetView date={date} />
        </PrintPortal>
      ) : null}
    </>
  );
}
