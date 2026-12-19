import { useCalendar, useDigitSet, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  DateInput,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  setWorkingDate,
  useWorkingDate,
} from "@sarbast/ui-kit";
import { useState } from "react";

/**
 * Status-bar working date (exam row 6): shows the business date, opens a small dialog to pick a session-wide
 * default date for new documents, and turns the warning colour while that date is not the business date.
 */
export function WorkingDateButton({ businessDate }: { businessDate: string }) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const calendarSet = useCalendar();
  const digitSet = useDigitSet();
  const working = useWorkingDate();
  const [open, setOpen] = useState(false);
  const calendar = (locale === "fa" || locale === "ckb") && calendarSet === "local" ? "jalali" : "gregorian";
  const digits =
    digitSet === "latn"
      ? "latn"
      : locale === "fa"
        ? "persian"
        : locale === "ckb" || locale === "ar"
          ? "arabic"
          : "latn";
  const differs = working !== null && working !== businessDate;
  return (
    <>
      <button
        type="button"
        data-testid="working-date-button"
        data-differs={differs ? "true" : "false"}
        className={
          differs
            ? "rounded px-1 font-medium text-warning underline"
            : "rounded px-1 underline-offset-2 hover:underline"
        }
        onClick={() => setOpen(true)}
      >
        {working
          ? t("shell.working_date.status", { date: fmt.date(working) })
          : t("shell.status.business_date", { date: fmt.date(businessDate) })}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("shell.working_date.title")}</DialogTitle>
            <DialogDescription>{t("shell.working_date.hint")}</DialogDescription>
          </DialogHeader>
          <DateInput
            data-testid="working-date-input"
            aria-label={t("shell.working_date.title")}
            value={working ?? businessDate}
            onChange={(iso) => setWorkingDate(iso === "" ? null : iso)}
            calendar={calendar}
            digits={digits}
            labels={{ today: t("core.date.today"), prevDay: t("core.date.prev_day"), nextDay: t("core.date.next_day") }}
          />
          {differs ? <p className="text-small text-warning">{t("shell.working_date.differs")}</p> : null}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              data-testid="working-date-reset"
              onClick={() => {
                setWorkingDate(null);
                setOpen(false);
              }}
            >
              {t("shell.working_date.reset")}
            </Button>
            <Button onClick={() => setOpen(false)}>{t("shell.working_date.done")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
