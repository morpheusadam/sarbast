import { type Cheque, decSub, type DocumentRow, type Money, type Party } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, getDevicePref, StatusChip, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { CircleCheck } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { addDaysIso, docPath, docStatusTone, docTypeKey, useCoreQuery, useMoney } from "../lib";
import { Panel } from "../ui";
import { PREF } from "./settings-prefs";

export const rowClass =
  "-mx-2 flex min-h-touch items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";

/** A sum of amounts in one currency; `unit` is used when the list is empty. */
export function sumMoney(list: readonly Money[], unit: Money["unit"]): Money {
  return {
    unit: list[0]?.unit ?? unit,
    minor: String(list.reduce((s, m) => s + BigInt(m.minor), 0n)) as Money["minor"],
  };
}

export function PanelList({ empty, children }: { empty: string; children: readonly ReactNode[] }) {
  if (children.length === 0) return <p className="py-4 text-center text-small text-muted-foreground">{empty}</p>;
  return <ul className="flex flex-col divide-y">{children}</ul>;
}

const CHEQUE_DAYS_KEY = "sarbast.alert.chequeDays";
/** Days ahead that open cheques raise an alert (TP-177); stored per device, default 7. */
export function getChequeAlertDays(): number {
  const raw = localStorage.getItem(CHEQUE_DAYS_KEY);
  const n = Number(raw);
  return raw !== null && Number.isInteger(n) && n >= 0 && n <= 365 ? n : 7;
}
export function setChequeAlertDays(days: number): void {
  const n = Number.isFinite(days) ? Math.trunc(days) : 7;
  localStorage.setItem(CHEQUE_DAYS_KEY, String(Math.min(365, Math.max(0, n))));
}

/** Cheques still open and due within the alert days of the business date, oldest first. */
export function useDueCheques(today: string | undefined): Cheque[] {
  const list = useCoreQuery("core.cheque.list", {}, !!today);
  if (!today) return [];
  const until = addDaysIso(today, getChequeAlertDays());
  return (list.data ?? [])
    .filter((c) => (c.status === "on_hand" || c.status === "deposited" || c.status === "issued") && c.due_date <= until)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
}

let chequeAlertShown = false;

/** Tahesab "show alerts when the program starts": the master switch plus an optional per-alert switch (all per device). */
export function startAlertsOn(kind?: string): boolean {
  if (!getDevicePref<boolean>(PREF.alertsOnStart, true)) return false;
  return kind === undefined || getDevicePref<boolean>(kind, true);
}

let draftAlertShown = false;

/** Warns once per app session that unfinished documents are waiting (Tahesab "alert for temporary documents"). */
export function useDraftsAlert(openDocuments: number | undefined): void {
  const t = useT();
  const toast = useToast();
  useEffect(() => {
    if (openDocuments === undefined || draftAlertShown) return;
    draftAlertShown = true;
    if (openDocuments > 0 && startAlertsOn(PREF.alertDrafts))
      toast.add({ title: t("core.alert.drafts_open", { count: openDocuments }), type: "warning" });
  }, [openDocuments, t, toast]);
}

/** Warns once per app session when open cheques fall due within a week (TP-243). */
export function useChequeAlert(cheques: readonly Cheque[], ready: boolean): void {
  const t = useT();
  const toast = useToast();
  const count = cheques.length;
  useEffect(() => {
    if (!ready || chequeAlertShown) return;
    chequeAlertShown = true;
    if (count > 0 && startAlertsOn(PREF.unpaidCheques))
      toast.add({ title: t("core.alert.cheques_due", { count }), type: "warning" });
  }, [ready, count, t, toast]);
}

let birthdayAlertShown = false;

/** Names of contacts whose birthday falls today or in the next `days` days (month and day of the stored date). */
export function upcomingBirthdays(parties: readonly Party[], today: string, days = 5): string[] {
  const base = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const out: string[] = [];
  for (const p of parties) {
    const b = p.profile?.birth_date;
    if (!b || !/^\d{4}-\d{2}-\d{2}/.test(b)) continue;
    const m = +b.slice(5, 7) - 1;
    const d = +b.slice(8, 10);
    let at = Date.UTC(+today.slice(0, 4), m, d);
    if (at < base) at = Date.UTC(+today.slice(0, 4) + 1, m, d);
    if ((at - base) / 86400000 <= days) out.push(p.name);
  }
  return out;
}

/** Warns once per app session about contact birthdays in the next five days (TP-244). */
export function useBirthdayAlert(parties: readonly Party[] | undefined, today: string | undefined): void {
  const t = useT();
  const toast = useToast();
  useEffect(() => {
    if (!parties || !today || birthdayAlertShown) return;
    birthdayAlertShown = true;
    if (!startAlertsOn()) return;
    const names = upcomingBirthdays(parties, today, getDevicePref<number>(PREF.birthdayDays, 3));
    if (names.length > 0)
      toast.add({
        title: t("core.alert.birthdays", { count: names.length, names: names.slice(0, 3).join(", ") }),
        type: "info",
      });
  }, [parties, today, t, toast]);
}

export function isBelowReorder(onHand: string, reorder: string): boolean {
  const diff = decSub(onHand, reorder);
  return diff === "0" || diff.startsWith("-");
}

export function RecentDocuments({ rows, limit = 8 }: { rows: readonly DocumentRow[]; limit?: number }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
  return (
    <Panel
      title={t("core.home.recent")}
      actions={
        <Button variant="ghost" size="sm" render={<Link to="/documents" />}>
          {t("core.common.view_all")}
        </Button>
      }
    >
      <PanelList empty={t("core.home.recent_empty")}>
        {recent.map((row) => {
          const path = docPath(row);
          const body = (
            <>
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="truncate font-medium">{row.party_name || t(docTypeKey(row.type))}</span>
                <span className="shrink-0 text-caption text-muted-foreground">
                  {t(docTypeKey(row.type))} · <bdi dir="ltr">{row.number}</bdi> · {fmt.date(row.date)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {row.status === "posted" ? null : (
                  <StatusChip tone={docStatusTone[row.status]}>{t(`core.status.${row.status}`)}</StatusChip>
                )}
                <Amount value={money.amount(row.amount)} className="font-medium" />
              </span>
            </>
          );
          return (
            <li key={row.id}>
              {path ? (
                <Link to={path} className={rowClass}>
                  {body}
                </Link>
              ) : (
                <div className={rowClass}>{body}</div>
              )}
            </li>
          );
        })}
      </PanelList>
    </Panel>
  );
}

const STEPS = [
  { key: "core.home.start.contact", to: "/contacts", search: { new: "1" } },
  { key: "core.home.start.item", to: "/items", search: { new: "1" } },
  { key: "core.home.start.sale", to: "/sales/new", search: {} },
  { key: "core.home.start.receive", to: "/money", search: { new: "receipt" } },
] as const;

/** A new company sees what to do first instead of a wall of zeros. */
export function GettingStarted() {
  const t = useT();
  return (
    <Panel title={t("core.home.start.title")}>
      <ol className="flex flex-col divide-y" data-testid="getting-started">
        {STEPS.map((step) => (
          <li key={step.key}>
            <Link to={step.to} search={step.search} className={rowClass}>
              <span className="flex items-center gap-2">
                <CircleCheck aria-hidden className="size-4 text-muted-foreground" />
                {t(step.key)}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
