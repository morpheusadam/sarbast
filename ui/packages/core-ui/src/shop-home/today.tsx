import type { ShopChequeSide, ShopDashboard, ShopDebts } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { rowClass } from "../screens/desk-parts";
import { Panel } from "../ui";
import type { Go, Shown } from "./charts";

function Line({ go, label, figure }: { go: Go; label: ReactNode; figure: ReactNode }) {
  return (
    <li>
      <Link {...go} className={rowClass}>
        <span className="truncate">{label}</span>
        <span className="shrink-0 font-medium tabular-nums">{figure}</span>
      </Link>
    </li>
  );
}

function Group({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <h3 className="text-small font-medium text-muted-foreground">{title}</h3>
      <ul className="flex flex-col divide-y">{children}</ul>
    </div>
  );
}

function Cheques({
  side,
  dir,
  title,
  shown,
  testId,
}: {
  dir: "received" | "issued";
  side: ShopChequeSide;
  title: string;
  shown: Shown;
  testId: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const rows = (["overdue", "today", "week"] as const).filter((k) => side[k].count > 0);
  if (rows.length === 0) return null;
  return (
    <Group title={title} testId={testId}>
      {rows.map((k) => (
        <Line
          key={k}
          go={{ to: "/cheques", search: { dir, due: k } }}
          label={t(`core.shophome.cheque_${k}`, { count: fmt.number(String(side[k].count)) })}
          figure={shown.full(side[k].amount)}
        />
      ))}
    </Group>
  );
}

function Debts({
  debts,
  title,
  report,
  shown,
  testId,
}: {
  debts: ShopDebts;
  title: string;
  report: Go;
  shown: Shown;
  testId: string;
}) {
  const t = useT();
  const fmt = useFormat();
  if (debts.count === 0) return null;
  return (
    <Group title={title} testId={testId}>
      {debts.rows.map((r) => (
        <Line
          key={`${r.party_id}-${r.amount.unit}`}
          go={{ to: "/contacts/$id", params: { id: r.party_id } }}
          label={
            <>
              {r.name}{" "}
              <span className="text-caption text-muted-foreground">
                {r.days > 0
                  ? t("core.shophome.days_late", { days: fmt.number(String(r.days)) })
                  : t("core.shophome.due_soon")}
              </span>
            </>
          }
          figure={shown.full(r.amount)}
        />
      ))}
      <Line
        go={report}
        label={t("core.shophome.all_of", { count: fmt.number(String(debts.count)) })}
        figure={[debts.amount, ...debts.foreign].map((m) => shown.full(m)).join(" · ")}
      />
    </Group>
  );
}

/** What needs doing today. Groups with nothing in them are not shown. */
export function Today({ data, drafts, shown }: { data: ShopDashboard; drafts: number; shown: Shown }) {
  const t = useT();
  const fmt = useFormat();
  const { cheques, debts, bills, low_stock: low } = data;
  const due = (side: ShopChequeSide) => side.overdue.count + side.today.count + side.week.count;
  const busy =
    (cheques ? due(cheques.received) + due(cheques.issued) : 0) +
    (debts?.count ?? 0) +
    (bills?.count ?? 0) +
    (low?.count ?? 0);
  return (
    <Panel title={t("core.shophome.today_work")}>
      {busy === 0 ? <p className="text-muted-foreground">{t("core.shophome.nothing_due")}</p> : null}
      <div className="gap-x-6 md:columns-2 xl:columns-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
        {cheques ? (
          <>
            <Cheques
              testId="today-cheques-in"
              dir="received"
              title={t("core.shophome.cheques_in")}
              side={cheques.received}
              shown={shown}
            />
            <Cheques
              testId="today-cheques-out"
              dir="issued"
              title={t("core.shophome.cheques_out")}
              side={cheques.issued}
              shown={shown}
            />
          </>
        ) : null}
        {debts ? (
          <Debts
            testId="today-debts"
            title={t("core.shophome.debts")}
            report={{ to: "/reports/aged_receivables" }}
            debts={debts}
            shown={shown}
          />
        ) : null}
        {bills ? (
          <Debts
            testId="today-bills"
            title={t("core.shophome.bills")}
            report={{ to: "/purchases", search: { view: "open" } }}
            debts={bills}
            shown={shown}
          />
        ) : null}
        {low && low.count > 0 ? (
          <Group title={t("core.shophome.low_stock")} testId="today-low">
            {low.rows.map((r) => (
              <Line
                key={r.item_id}
                go={{ to: "/items/$id", params: { id: r.item_id } }}
                label={r.name}
                figure={t("core.shophome.left", { qty: fmt.number(r.on_hand) })}
              />
            ))}
            <Line
              go={{ to: "/stock" }}
              label={t("core.shophome.all_of", { count: fmt.number(String(low.count)) })}
              figure=""
            />
          </Group>
        ) : null}
      </div>
      <Link to="/documents" search={{ status: "draft" }} className={rowClass} data-testid="home-open-docs">
        {t("core.home.todo_drafts", { count: fmt.number(String(drafts)) })}
      </Link>
    </Panel>
  );
}
