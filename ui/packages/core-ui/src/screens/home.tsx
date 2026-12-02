import type { DocumentRow } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, DirectionalIcon, Input, Label, QueryState, StatCard, StatusChip } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Banknote, FileText, HandCoins, Plus, ReceiptText, UserPlus, Wallet } from "lucide-react";
import { useId, useState } from "react";
import { docPath, docStatusTone, docTypeKey, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel } from "../ui";
import { InboxLine } from "./inbox";

function ViewAll({ to }: { to: string }) {
  const t = useT();
  return (
    <Button variant="ghost" size="sm" render={<Link to={to} />}>
      {t("core.common.view_all")}
      <DirectionalIcon icon={ArrowRight} mirror className="size-4" />
    </Button>
  );
}

function RecentRow({ row }: { row: DocumentRow }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const path = docPath(row);
  const body = (
    <>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{row.party_name || t(docTypeKey(row.type))}</span>
        <span className="text-caption text-muted-foreground">
          {t(docTypeKey(row.type))} · <bdi dir="ltr">{row.number}</bdi> · {fmt.date(row.date)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-3">
        <StatusChip tone={docStatusTone[row.status]}>{t(`core.status.${row.status}`)}</StatusChip>
        <Amount value={money.amount(row.amount)} className="font-medium" />
      </span>
    </>
  );
  return path ? (
    <Link
      to={path}
      className="-mx-2 flex min-h-touch items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {body}
    </Link>
  ) : (
    <div className="flex min-h-touch items-center justify-between gap-3 py-2">{body}</div>
  );
}

/** The desk: today's numbers, what needs attention, recent work and a quick note. */
export function HomeScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const desk = useCoreQuery("core.home.desk", {});
  const [draft, setDraft] = useState("");
  const draftId = useId();
  const hintId = useId();
  const d = desk.data;

  return (
    <div className="mx-auto flex w-full max-w-[96rem] flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-bold" data-testid="home-greeting">
            {d ? t("core.home.greeting", { name: d.user_name }) : t("core.home.title")}
          </h1>
          <p className="text-muted-foreground" data-testid="home-date">
            {d ? t("core.home.today", { date: fmt.date(d.business_date) }) : t("core.common.loading")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button render={<Link to="/sales/new" />}>
            <Plus aria-hidden />
            {t("core.action.new_sale")}
          </Button>
          <Button variant="outline" render={<Link to="/money" search={{ new: "receipt" }} />}>
            <HandCoins aria-hidden />
            {t("core.action.receive")}
          </Button>
          <Button variant="outline" render={<Link to="/contacts" search={{ new: "1" }} />}>
            <UserPlus aria-hidden />
            {t("core.action.new_contact")}
          </Button>
        </div>
      </header>

      <QueryState
        pending={desk.isPending}
        error={desk.error ? errorText(desk.error) : null}
        onRetry={() => desk.refetch()}
      >
        {d ? (
          <>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label={t("core.home.sales_today")}
                icon={ReceiptText}
                value={<Amount value={money.amount(d.sales_today)} unit={fmt.currency(d.sales_today.unit)} />}
                hint={t("core.home.sales_count", { count: fmt.number(d.sales_today_count) })}
              />
              <StatCard
                label={t("core.home.cash_on_hand")}
                icon={Wallet}
                value={<Amount value={money.amount(d.cash_on_hand)} unit={fmt.currency(d.cash_on_hand.unit)} />}
              />
              <StatCard
                label={t("core.home.receivables_due")}
                icon={Banknote}
                value={
                  <Amount
                    value={money.amount(d.receivables_due)}
                    unit={fmt.currency(d.receivables_due.unit)}
                    tone="debit"
                  />
                }
              />
              <StatCard
                testId="home-open-docs"
                label={t("core.home.open_documents_label")}
                icon={FileText}
                value={<Amount value={fmt.number(d.open_documents)} />}
                hint={t("core.home.open_documents_hint")}
              />
            </div>

            <div className="grid gap-4 xl:grid-cols-3">
              <Panel title={t("core.home.recent")} className="xl:col-span-2" actions={<ViewAll to="/documents" />}>
                {d.recent.length === 0 ? (
                  <p className="py-6 text-center text-muted-foreground">{t("core.home.recent_empty")}</p>
                ) : (
                  <ul className="flex flex-col divide-y">
                    {d.recent.map((row) => (
                      <li key={row.id}>
                        <RecentRow row={row} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title={t("core.home.tasks")} actions={<ViewAll to="/inbox" />}>
                {d.tasks.length === 0 ? (
                  <p className="py-6 text-center text-muted-foreground">{t("core.inbox.empty")}</p>
                ) : (
                  <ul className="flex flex-col divide-y">
                    {d.tasks.map((item) => (
                      <li key={item.id} className="py-2">
                        <InboxLine item={item} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </>
        ) : null}
      </QueryState>

      <Panel>
        <div className="flex flex-col gap-2">
          <Label htmlFor={draftId} className="text-body font-semibold">
            {t("core.home.draft_label")}
          </Label>
          <Input
            id={draftId}
            aria-describedby={hintId}
            data-testid="draft-input"
            dir="auto"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <p id={hintId} className="text-small text-muted-foreground">
            {t("core.home.draft_hint")}
          </p>
        </div>
      </Panel>
    </div>
  );
}
