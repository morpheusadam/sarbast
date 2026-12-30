import type { IsoDate, Money, ShopDashboard, ShopStatus } from "@sarbast/client-core";
import { useCalendar, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate, todayIso } from "../lib";
import { useClassic } from "../shop";
import { convertMinor } from "../shop-invoice-math";
import { BarList, ColumnChart } from "../shop-home/charts";
import { useShown } from "../shop-home/charts";
import { homeRange } from "../shop-home/period";
import { Panel, Screen, TextField } from "../ui";
import { useYearRange, YearSwitch } from "../years";
import { LinkButton } from "./kit";

const STATUSES: readonly ShopStatus[] = ["draft", "unpaid", "partial", "paid", "overdue", "void"];
const TONES = {
  draft: "draft",
  unpaid: "info",
  partial: "warning",
  paid: "profit",
  overdue: "loss",
  void: "loss",
} as const;

/** What one unit of money is worth in the shop's other currency, at today's dollar rate. */
function useOther(rate: string | null | undefined) {
  const money = useMoney();
  return (m: Money): string | null => {
    if (!rate) return null;
    const to = m.unit === "USD" ? "IRT" : "USD";
    const minor = convertMinor(BigInt(m.minor), m.unit, to, m.unit === "USD" ? "IRT" : m.unit, () => rate);
    return minor === null ? null : money.full({ unit: to, minor: String(minor) as Money["minor"] });
  };
}

function Card({ label, value, lines, bad }: { label: string; value: ReactNode; lines?: ReactNode[]; bad?: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card p-4">
      <span className="text-small text-muted-foreground">{label}</span>
      <span className={bad ? "text-title tabular-nums text-destructive" : "text-title tabular-nums"}>{value}</span>
      {lines?.map((line, i) =>
        line ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed lines of one card
          <span key={i} className="text-small text-muted-foreground">
            {line}
          </span>
        ) : null,
      )}
    </div>
  );
}

function CountCard({ label, value, to }: { label: string; value: number | undefined; to: string }) {
  const fmt = useFormat();
  if (value === undefined) return null;
  return (
    <Link to={to} className="flex flex-col gap-1 rounded-xl border bg-card p-4 hover:bg-accent">
      <span className="text-small text-muted-foreground">{label}</span>
      <span className="text-title tabular-nums">{fmt.number(String(value))}</span>
    </Link>
  );
}

function useDashboard(from: IsoDate, to: IsoDate) {
  const calendar = useCalendar();
  const locale = useLocale();
  return useCoreQuery("core.dashboard.shop", {
    from,
    to,
    prev_from: from,
    prev_to: to,
    calendar: calendar === "local" && locale === "fa" ? "jalali" : "gregorian",
  });
}

function Charts({ data }: { data: ShopDashboard }) {
  const t = useT();
  const fmt = useFormat();
  const shown = useShown(false);
  const locale = useLocale();
  const calendar = useCalendar();
  const month = (iso: string) =>
    new Intl.DateTimeFormat(calendar === "local" && locale === "fa" ? "fa-IR-u-ca-persian" : locale, {
      month: "short",
    }).format(new Date(`${iso}T12:00:00Z`));
  const columns = (rows: { from: IsoDate; to: IsoDate }[], values: (i: number) => Money[]) =>
    rows.map((r, i) => ({
      key: r.from,
      label: month(r.from),
      tick: month(r.from),
      values: values(i),
      go: { to: "/reports" },
    }));
  const months = data.months ?? [];
  const flow = data.flow ?? [];
  const statuses = data.statuses;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Panel
        title={t("core.classic.office.sales_expenses")}
        className="lg:col-span-2"
        actions={<span className="text-small text-muted-foreground">{t("core.classic.office.six_months")}</span>}
      >
        <ColumnChart
          series={[
            { label: t("core.classic.office.sales"), color: "var(--chart-sales)" },
            { label: t("core.classic.office.expenses_short"), color: "var(--chart-expense)" },
          ]}
          columns={columns(months, (i) => [months[i]?.sales as Money, months[i]?.expenses as Money])}
          shown={shown}
          testId="home-sales-chart"
        />
      </Panel>
      {statuses ? (
        <Panel title={t("core.classic.office.invoice_status")}>
          <p className="text-small text-muted-foreground">{t("core.classic.office.by_status")}</p>
          {STATUSES.some((s) => statuses[s]) ? (
            <BarList
              color="var(--chart-sales)"
              testId="home-statuses"
              rows={STATUSES.map((s) => ({
                key: s,
                label: t(`core.classic.office.status.${s}`),
                value: statuses[s],
                text: fmt.number(String(statuses[s])),
                go: { to: "/sales" },
              }))}
            />
          ) : (
            <p className="text-small text-muted-foreground">{t("core.classic.office.no_invoices")}</p>
          )}
        </Panel>
      ) : null}
      {data.flow ? (
        <Panel title={t("core.classic.office.flow")} className="lg:col-span-3">
          <p className="text-small text-muted-foreground">{t("core.classic.office.flow_hint")}</p>
          <ColumnChart
            series={[
              { label: t("core.classic.office.flow_in"), color: "var(--chart-sales)" },
              { label: t("core.classic.office.flow_out"), color: "var(--chart-expense)" },
            ]}
            columns={columns(flow, (i) => [flow[i]?.in as Money, flow[i]?.out as Money])}
            shown={shown}
            testId="home-flow-chart"
          />
        </Panel>
      ) : null}
    </div>
  );
}

function Latest() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const rows = useCoreQuery("core.invoice.page", { kind: "sale", limit: 8 }).data?.rows ?? [];
  const today = todayIso();
  const statusOf = (r: (typeof rows)[number]): ShopStatus => {
    if (r.status !== "posted") return r.status;
    if (r.pay_status !== "unpaid") return r.pay_status;
    return r.due_date && r.due_date < today ? "overdue" : "unpaid";
  };
  return (
    <Panel
      title={t("core.classic.office.latest")}
      actions={
        <Button variant="ghost" size="sm" render={<Link to="/sales" />}>
          {t("core.classic.office.see_all")}
        </Button>
      }
    >
      {rows.length ? (
        <div className="overflow-x-auto">
          <Table data-testid="home-latest">
            <TableHeader>
              <TableRow>
                <TableHead>{t("core.classic.number")}</TableHead>
                <TableHead>{t("core.classic.customer")}</TableHead>
                <TableHead>{t("core.classic.date")}</TableHead>
                <TableHead className="text-end">{t("core.classic.amount")}</TableHead>
                <TableHead>{t("core.classic.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link to={`/sales/${r.id}`} className="text-primary underline">
                      {fmt.digits(String(r.number ?? "—"))}
                    </Link>
                  </TableCell>
                  <TableCell>{r.party_name ?? "—"}</TableCell>
                  <TableCell>{fmt.date(r.date)}</TableCell>
                  <TableCell className="text-end tabular-nums">{money.full(r.total)}</TableCell>
                  <TableCell>
                    <StatusChip tone={TONES[statusOf(r)]}>{t(`core.classic.office.status.${statusOf(r)}`)}</StatusChip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="text-small text-muted-foreground">{t("core.classic.office.no_invoices")}</p>
      )}
    </Panel>
  );
}

/** The shop's first page: the old cards, charts and latest invoices. */
export function ClassicHome() {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const calendar = useCalendar();
  const money = useMoney();
  const me = useCoreQuery("core.session.me", {}).data;
  const company = useCoreQuery("core.system.hello", {}).data?.company_name;
  const today = workingDate();
  const year = useYearRange();
  const month = homeRange(today, "month", locale, { from: "", to: "" }, calendar === "local" && locale === "fa");
  const all = useDashboard(year?.from ?? month.from, year?.to ?? month.to).data;
  const now = useDashboard(month.from, month.to).data;
  const other = useOther(all?.usd_rate?.rate);
  const equal = (m: Money | undefined) => {
    const value = m ? other(m) : null;
    return value ? t("core.classic.office.equal", { value }) : null;
  };
  const inMonth = (m: Money | undefined) => (m ? t("core.classic.office.this_month", { value: money.full(m) }) : null);
  const value = (m: Money | undefined) => (m ? money.full(m) : "—");
  return (
    <Screen
      title={t("core.classic.office.hello", { name: me?.display_name ?? "" })}
      description={[company, fmt.date(today)].filter(Boolean).join(" · ")}
      actions={
        <>
          <LinkButton to="/sales/new" primary>
            {t("core.classic.office.new_invoice")}
          </LinkButton>
          <LinkButton to="/settings/companies">{t("core.classic.office.change_account")}</LinkButton>
        </>
      }
      testId="classic-home"
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="shop-counts">
        {all?.sales ? (
          <Card
            label={t("core.classic.office.total_sales")}
            value={value(all.sales.amount)}
            lines={[equal(all.sales.amount)]}
          />
        ) : null}
        {all?.received ? (
          <Card
            label={t("core.classic.office.received")}
            value={value(all.received.amount)}
            lines={[equal(all.received.amount), inMonth(now?.received?.amount)]}
          />
        ) : null}
        {all?.receivable ? (
          <Card
            label={t("core.classic.office.receivable")}
            value={value(all.receivable.amount)}
            lines={[equal(all.receivable.amount), t("core.classic.office.unpaid_invoices")]}
          />
        ) : null}
        {all?.expenses ? (
          <Card
            label={t("core.classic.office.expenses")}
            value={value(all.expenses.amount)}
            lines={[equal(all.expenses.amount), inMonth(now?.expenses?.amount)]}
          />
        ) : null}
      </div>
      {all?.cash ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[all.cash.amount, ...all.cash.foreign].map((m) => (
            <Link key={m.unit} to="/banks" className="hover:opacity-80">
              <Card
                label={t("core.classic.office.balance", { currency: fmt.currency(m.unit) })}
                value={money.full(m)}
                bad={m.minor.startsWith("-")}
              />
            </Link>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="home-open-docs">
        <CountCard label={t("core.classic.office.invoices")} value={all?.counts.invoices} to="/sales" />
        <CountCard label={t("core.classic.office.customers")} value={all?.counts.customers} to="/contacts" />
        <CountCard label={t("core.classic.office.goods")} value={all?.counts.items} to="/items" />
        <CountCard label={t("core.classic.office.warehouses")} value={all?.counts.warehouses} to="/stock" />
      </div>
      {all ? <Charts data={all} /> : null}
      {all?.can.sales ? <Latest /> : null}
    </Screen>
  );
}

/** The dollar rate beside the year in the top bar. */
function ClassicRate() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.settings.get", {}).data;
  const save = useCoreMutation("core.rate.set");
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const base = settings?.profile.currency;
  if (!base || base === "USD") return null;
  const rate = settings.rates
    .filter((r) => r.code === "USD")
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]?.rate;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setValue(rate ?? "");
      }}
    >
      <PopoverTrigger render={<Button variant="outline" size="sm" data-testid="classic-rate" />}>
        <span className="text-muted-foreground">{t("core.classic.office.dollar")}</span>
        {rate ? fmt.number(rate) : t("core.classic.office.set_rate")}
      </PopoverTrigger>
      <PopoverContent>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = value.trim();
            if (!clean) return;
            save.mutate({ code: "USD", rate: clean, date: todayIso() }, { onSuccess: () => setOpen(false) });
          }}
        >
          <TextField
            label={t("core.classic.office.today_rate", { currency: fmt.currency(base) })}
            value={value}
            onChange={setValue}
            inputMode="decimal"
            required
            hint={t("core.classic.office.rate_hint")}
          />
          <Button type="submit" disabled={save.isPending} data-testid="classic-rate-save">
            {t("core.classic.office.save")}
          </Button>
          {save.error ? (
            <p role="alert" className="text-small text-destructive">
              {errorText(save.error)}
            </p>
          ) : null}
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function ShopHeader() {
  const classic = useClassic();
  return (
    <>
      {classic ? <ClassicRate /> : null}
      <YearSwitch />
    </>
  );
}
