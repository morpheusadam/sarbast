import type { ReportResult } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Link } from "@tanstack/react-router";

/** What the reader of a shop report should know before trusting its figures. */
export function ReportNotes({ data }: { data: ReportResult }) {
  const t = useT();
  const fmt = useFormat();
  if (!data.compared && !data.cost_missing && !data.rate_missing && !data.as_of) return null;
  return (
    <div className="grid gap-2 xl:col-span-3" data-testid="report-notes">
      {data.cost_missing ? (
        <p role="alert" className="rounded-lg border border-destructive p-3" data-testid="report-cost-missing">
          {t("core.report.cost_missing", { count: data.cost_missing })}{" "}
          <Link
            to={"/reports/sold_without_cost" as never}
            search={{ from: data.from, to: data.to } as never}
            className="inline-block py-2 font-medium underline underline-offset-4"
          >
            {t("core.report.cost_missing_open")}
          </Link>
        </p>
      ) : null}
      {data.as_of ? (
        <p className="text-caption text-muted-foreground" data-testid="report-as-of">
          {t("core.report.as_of", { to: fmt.date(data.to) })}
        </p>
      ) : null}
      {data.rate_missing ? <p className="text-caption text-muted-foreground">{t("core.report.rate_missing")}</p> : null}
      {data.compared ? (
        <p className="text-caption text-muted-foreground">
          {t("core.report.compared", { from: fmt.date(data.compared.from), to: fmt.date(data.compared.to) })}
        </p>
      ) : null}
    </div>
  );
}

/** The look of a profit and loss line: a sum stands out, a note stays quiet. */
export const LINE_STYLE: Readonly<Record<string, string>> = {
  sum: "font-semibold",
  total: "border-t-2 font-bold",
  info: "text-muted-foreground",
};
