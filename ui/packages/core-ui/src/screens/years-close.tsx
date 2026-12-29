import { type FiscalYear } from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { Lock } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useErrorText } from "../lib";
import { Panel } from "../ui";
import { useFiscalYears, useYearName } from "../years";

/**
 * The shop's year close: one button per ended year. The server writes the closing entry and locks
 * the days up to the year's end; reopening uses the same step back as a closed day.
 */
export function ShopYearsPanel() {
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const years = useFiscalYears();
  const name = useYearName();
  const close = useCoreMutation("core.years.close");
  const [asking, setAsking] = useState<FiscalYear | null>(null);
  if (!years) return null;

  const submit = (year: FiscalYear) => {
    setAsking(null);
    close.mutate(
      { date: year.to },
      {
        onSuccess: () => toast.add({ title: t("core.years.closed_toast", { year: name(year) }), type: "success" }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <Panel title={t("core.years.title")} testId="close-years">
      <p className="text-small text-muted-foreground">{t("core.years.hint")}</p>
      <ul className="flex flex-col divide-y">
        {years.years.map((y) => (
          <li key={y.from} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
            <span className="font-medium tabular-nums">{name(y)}</span>
            <span className="text-small text-muted-foreground">
              {t("core.years.span", { from: fmt.date(y.from), to: fmt.date(y.to) })}
            </span>
            <span className="ms-auto flex items-center gap-2">
              <StatusChip tone={y.closed ? "neutral" : "info"}>
                {y.closed ? <Lock aria-hidden className="size-3" /> : null}
                {y.closed
                  ? t("core.years.closed")
                  : y.from === years.current.from
                    ? t("core.years.current")
                    : t("core.years.open")}
              </StatusChip>
              {!y.closed && y.to < years.today ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-touch md:min-h-8"
                  disabled={close.isPending || y.drafts > 0}
                  onClick={() => setAsking(y)}
                  data-testid={`year-close-${y.from}`}
                >
                  {t("core.years.close")}
                </Button>
              ) : null}
            </span>
            {!y.closed && y.to < years.today && y.drafts > 0 ? (
              <p className="w-full text-small text-warning">
                {t("core.years.drafts", { count: fmt.number(String(y.drafts)) })}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <Dialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("core.years.close_title", { year: asking ? name(asking) : "" })}</DialogTitle>
            <DialogDescription>{t("core.years.close_text")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(null)}>
              {t("core.common.cancel")}
            </Button>
            <Button onClick={() => asking && submit(asking)} data-testid="year-close-confirm">
              {t("core.years.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
