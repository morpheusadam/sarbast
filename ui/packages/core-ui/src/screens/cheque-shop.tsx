import type { Cheque, ChequeStatus } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip, ToggleGroup, ToggleGroupItem, useToast } from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useState } from "react";
import { addDaysIso, useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { FormDialog, Screen } from "../ui";
import { EndorseDialog } from "./cheque-dialogs";
import { CHEQUE_TONE } from "./cheque-tone";

/** What can happen to a cheque from each state, the usual step first. */
const NEXT: Record<ChequeStatus, readonly ChequeStatus[]> = {
  on_hand: ["deposited", "endorsed", "bounced", "returned"],
  deposited: ["cleared", "bounced"],
  cleared: [],
  bounced: ["returned"],
  issued: ["paid", "bounced"],
  paid: [],
  endorsed: ["bounced"],
  returned: [],
};
/** The steps that bring the debt back are asked about first. */
const UNDOES: readonly ChequeStatus[] = ["bounced", "returned"];
const WAITING: readonly ChequeStatus[] = ["on_hand", "deposited", "issued"];
const GROUPS = ["overdue", "week", "later", "done"] as const;
const SIDES = ["received", "issued"] as const;

function groupOf(c: Cheque, today: string, week: string): (typeof GROUPS)[number] {
  if (!WAITING.includes(c.status)) return "done";
  if (c.due_date < today) return "overdue";
  return c.due_date <= week ? "week" : "later";
}

/** The shop's cheques, received and given, by the day they fall due. */
export function ShopCheques() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.cheque.list", {});
  const status = useCoreMutation("core.cheque.status");
  // a link from the home asks for one side's open cheques by when they fall due
  const { dir, due } = useSearch({ strict: false }) as { dir?: string; due?: string };
  const goTo = useNavigate();
  const [side, setSide] = useState<(typeof SIDES)[number]>(dir === "issued" ? "issued" : "received");
  const [passing, setPassing] = useState<Cheque | null>(null);
  const [asking, setAsking] = useState<{ cheque: Cheque; to: ChequeStatus } | null>(null);

  const today = workingDate();
  const week = addDaysIso(today, 7);
  const dueIn = (c: Cheque, when: string) =>
    WAITING.includes(c.status) &&
    (when === "overdue"
      ? c.due_date < today
      : when === "today"
        ? c.due_date === today
        : c.due_date > today && c.due_date <= week);
  const rows = (list.data ?? [])
    .filter((c) => c.direction === side && (!due || dueIn(c, due)))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const move = (cheque: Cheque, to: ChequeStatus) =>
    status.mutate(
      { id: cheque.id, status: to },
      {
        onSuccess: () => {
          setAsking(null);
          toast.add({
            title: t("core.cheque.status_toast", { number: cheque.number, status: t(`core.cheque.status.${to}`) }),
            type: "success",
          });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  const act = (cheque: Cheque, to: ChequeStatus) => {
    if (to === "endorsed") return setPassing(cheque);
    if (UNDOES.includes(to)) return setAsking({ cheque, to });
    move(cheque, to);
  };

  return (
    <Screen title={t("core.cheque.title")} description={t("core.cheque.shop.description")} testId="shop-cheques">
      <ToggleGroup
        aria-label={t("core.cheque.direction")}
        value={[side]}
        onValueChange={(v) => {
          const next = v.at(-1) as (typeof SIDES)[number] | undefined;
          if (next) setSide(next);
        }}
      >
        {SIDES.map((s) => (
          <ToggleGroupItem key={s} value={s} className="min-h-touch px-4" data-testid={`cheques-${s}`}>
            {t(`core.cheque.shop.side.${s}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {due ? (
        <Button
          variant="secondary"
          size="sm"
          className="self-start"
          data-testid="cheque-filter"
          onClick={() => goTo({ to: "/cheques", search: {}, replace: true })}
        >
          {t(`core.shophome.due_${due}` as never)}
          <X aria-hidden />
        </Button>
      ) : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={6}
      >
        {rows.length === 0 ? (
          <p className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
            {t("core.cheque.empty")}
          </p>
        ) : (
          GROUPS.map((group) => {
            const found = rows.filter((c) => groupOf(c, today, week) === group);
            if (!found.length) return null;
            const unit = found[0]?.amount.unit;
            const one = found.every((c) => c.amount.unit === unit);
            const sum = found.reduce((s, c) => s + BigInt(c.amount.minor), 0n);
            return (
              <section key={group} data-testid={`cheque-group-${group}`}>
                <h2 className="mb-2 flex flex-wrap justify-between gap-2 text-small font-semibold">
                  <span>{t(`core.cheque.shop.group.${group}`)}</span>
                  {one && unit && group !== "done" ? (
                    <span>{money.full({ unit, minor: String(sum) as Cheque["amount"]["minor"] })}</span>
                  ) : null}
                </h2>
                <ul className="divide-y rounded-xl border bg-card">
                  {found.map((c) => (
                    <li key={c.id} className="flex flex-col gap-2 p-4" data-testid="cheque-row">
                      <div className="flex items-start justify-between gap-3">
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="truncate font-medium">{c.party_name}</span>
                          <span className="text-caption text-muted-foreground">
                            {t("core.cheque.shop.due", { date: fmt.date(c.due_date) })}
                            {c.bank ? ` · ${c.bank}` : ""}
                            {c.number ? (
                              <>
                                {" · "}
                                <bdi dir="ltr">{c.number}</bdi>
                              </>
                            ) : null}
                            {c.endorsed_to ? ` · ${t("core.cheque.shop.passed_to", { party: c.endorsed_to })}` : ""}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <span className="font-semibold">{money.full(c.amount)}</span>
                          <StatusChip tone={CHEQUE_TONE[c.status]}>{t(`core.cheque.status.${c.status}`)}</StatusChip>
                        </span>
                      </div>
                      {NEXT[c.status].length ? (
                        <div className="flex flex-wrap gap-2">
                          {NEXT[c.status].map((to, i) => (
                            <Button
                              key={to}
                              size="sm"
                              variant={i === 0 && !UNDOES.includes(to) ? "secondary" : "outline"}
                              disabled={status.isPending}
                              onClick={() => act(c, to)}
                              data-testid={`cheque-${to}`}
                            >
                              {t(`core.cheque.shop.do.${to as Exclude<ChequeStatus, "on_hand" | "issued">}`)}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </QueryState>
      {passing ? <EndorseDialog cheque={passing} onClose={() => setPassing(null)} /> : null}
      {asking ? (
        <FormDialog
          open
          onOpenChange={(o) => !o && setAsking(null)}
          title={t(`core.cheque.shop.do.${asking.to as "bounced" | "returned"}`)}
          submitLabel={t("core.cheque.shop.yes")}
          pending={status.isPending}
          onSubmit={() => move(asking.cheque, asking.to)}
          testId="cheque-confirm"
        >
          <p className="text-small">
            {t("core.cheque.shop.debt_back", {
              party: asking.cheque.party_name,
              amount: money.full(asking.cheque.amount),
            })}
          </p>
        </FormDialog>
      ) : null}
    </Screen>
  );
}
