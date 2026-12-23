import { useFormat, useLocale, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import {
  Amount,
  Button,
  Input,
  isTypingTarget,
  Kbd,
  KEYS,
  Label,
  matchKey,
  QueryState,
  useFormFactor,
} from "@sarbast/ui-kit";
import { Link, useNavigate } from "@tanstack/react-router";
import { BadgeDollarSign, HandCoins, ShoppingBag, ShoppingCart } from "lucide-react";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { ChecklistWidget } from "../home/checklist";
import { ClocksWidget } from "../home/clocks";
import { CurrenciesWidget } from "../home/currencies";
import { GoldChartWidget } from "../home/gold-chart";
import { MetalsWidget } from "../home/metals";
import { periodStart, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel } from "../ui";
import { CashFlowBars } from "./dashboard";
import {
  GettingStarted,
  useStartCard,
  PanelList,
  RecentDocuments,
  rowClass,
  sumMoney,
  useBirthdayAlert,
  useChequeAlert,
  useDraftsAlert,
  useDueCheques,
} from "./desk-parts";
import { InboxLine } from "./inbox";

/** DOM order is reading order: in RTL the sale tile sits at the start (right) edge. */
const TILES = [
  { key: "quickSale", label: "core.action.new_sale", icon: ShoppingCart, to: "/sales/new", search: {} },
  { key: "quickPurchase", label: "core.action.new_purchase", icon: ShoppingBag, to: "/purchases/new", search: {} },
  {
    key: "quickReceive",
    label: "core.action.receive",
    icon: BadgeDollarSign,
    to: "/money",
    search: { new: "receipt" },
  },
  { key: "quickPay", label: "core.action.pay", icon: HandCoins, to: "/money", search: { new: "payment" } },
] as const;

function Tiles() {
  const t = useT();
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || isTypingTarget(e.target)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const tile = TILES.find((x) => matchKey(e, x.key));
      if (!tile) return;
      e.preventDefault();
      navigate({ to: tile.to, search: tile.search });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="home-tiles">
      {TILES.map((tile) => (
        <Button
          key={tile.key}
          variant="outline"
          className="h-auto min-h-touch justify-between gap-2 py-3"
          render={<Link to={tile.to} search={tile.search} />}
        >
          <span className="flex items-center gap-2">
            <tile.icon aria-hidden />
            {t(tile.label)}
          </span>
          <Kbd className="max-md:hidden">{KEYS[tile.key].label}</Kbd>
        </Button>
      ))}
    </div>
  );
}

function DraftNote() {
  const t = useT();
  const [draft, setDraft] = useState("");
  const draftId = useId();
  const hintId = useId();
  return (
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
  );
}

/**
 * The desk (do the next thing): shortcut tiles, what waits for you, money on
 * hand and recent documents. Phones get the owner view: period, three numbers,
 * cash flow, approvals, recent documents.
 */
const CLOCK_FORMAT: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

/** Desk clock (Tahesab clock widget): device time, ticks every 30 s. */
function ClockWidget() {
  const t = useT();
  const locale = useLocale();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <time
      dateTime={now.toISOString()}
      aria-label={t("core.home.clock")}
      className="text-h2 font-semibold tabular-nums text-muted-foreground"
      data-testid="home-clock"
    >
      {now.toLocaleTimeString(locale, CLOCK_FORMAT)}
    </time>
  );
}

/** Support widget (Tahesab support widget): where to get help. */

const HIDDEN_KEY = "sarbast.home.hidden";
const hiddenListeners = new Set<() => void>();
function readHidden(): string {
  try {
    return localStorage.getItem(HIDDEN_KEY) ?? "";
  } catch {
    return "";
  }
}
function writeHidden(ids: string[]) {
  try {
    localStorage.setItem(HIDDEN_KEY, ids.join(","));
  } catch {
    /* storage unavailable: the choice lasts until reload only */
  }
  for (const f of hiddenListeners) f();
}
/** Bring every hidden home widget of this device back. */
export function resetHomeWidgets() {
  writeHidden([]);
}
/** Hidden home widgets of this device (Tahesab "reset widget positions": hide, and bring all back). */
function useHiddenWidgets() {
  const raw = useSyncExternalStore(
    (f) => {
      hiddenListeners.add(f);
      return () => hiddenListeners.delete(f);
    },
    readHidden,
    () => "",
  );
  const hidden = raw ? raw.split(",") : [];
  return {
    hidden,
    hide: (id: string) => writeHidden([...hidden.filter((x) => x !== id), id]),
    reset: () => writeHidden([]),
  };
}
function HideButton({ onHide }: { onHide: () => void }) {
  const t = useT();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onHide}
      aria-label={t("core.home.widget_hide")}
      data-testid="home-widget-hide"
    >
      ×
    </Button>
  );
}
/** Currency rates widget (Tahesab currency rates): the rates kept in Settings. */
export function RatesWidget({ onHide }: { onHide?: () => void }) {
  const t = useT();
  const settings = useCoreQuery("core.settings.get", {});
  const rates = settings.data?.rates ?? [];
  const base = settings.data?.profile.currency ?? "";
  return (
    <Panel title={t("core.home.rates")} actions={onHide ? <HideButton onHide={onHide} /> : undefined}>
      {rates.length === 0 ? (
        <p className="text-muted-foreground">{t("core.home.rates_empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1" data-testid="home-rates">
          {rates.map((r) => (
            <li key={r.code} className="flex items-center justify-between gap-3">
              <span dir="ltr">1 {r.code}</span>
              <span dir="ltr" className="font-medium">
                {r.rate} {base}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Link to="/settings/$section" params={{ section: "rates" }} className={rowClass}>
        {t("core.home.rates_edit")}
      </Link>
    </Panel>
  );
}
function SupportWidget({ onHide }: { onHide: () => void }) {
  const t = useT();
  return (
    <Panel title={t("core.home.support")} actions={<HideButton onHide={onHide} />}>
      <p className="text-muted-foreground">{t("core.home.support_hint")}</p>
      <Link to="/help" className={rowClass} data-testid="home-support">
        {t("core.home.support_open")}
      </Link>
    </Panel>
  );
}
/** Mobile widget (Tahesab mobile widget): open Sarbast on a phone through this address. */
function MobileWidget({ onHide }: { onHide: () => void }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const address = typeof window === "undefined" ? "" : window.location.origin;
  const copy = () => {
    void navigator.clipboard?.writeText(address).then(() => setCopied(true));
  };
  return (
    <Panel title={t("core.home.mobile")} actions={<HideButton onHide={onHide} />}>
      <p className="text-muted-foreground">{t("core.home.mobile_hint")}</p>
      <div className="flex items-center gap-2">
        <code dir="ltr" className="min-w-0 flex-1 truncate" data-testid="home-mobile-address">
          {address}
        </code>
        <Button variant="outline" size="sm" onClick={copy} data-testid="home-mobile-copy">
          {copied ? t("core.home.mobile_copied") : t("core.home.mobile_copy")}
        </Button>
      </div>
    </Panel>
  );
}
export function HomeScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const phone = useFormFactor() === "compact";
  const desk = useCoreQuery("core.home.desk", {});
  const docs = useCoreQuery("core.document.list", {});
  const d = desk.data;
  const cheques = useDueCheques(d?.business_date);
  useChequeAlert(cheques, !!d);
  const accounts = useCoreQuery("core.money.accounts", {});
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  useBirthdayAlert(parties.data, d?.business_date);
  useDraftsAlert(d ? Number(d.open_documents) : undefined);
  const start = useStartCard();
  const { enabled } = useModules();
  const homeWidgets = enabled
    .flatMap((m) => m.widgets ?? [])
    .filter((w) => w.home)
    .sort((a, b) => a.order - b.order);

  const todo = d ? (
    <Panel
      title={t("core.home.tasks")}
      actions={
        <Button variant="ghost" size="sm" render={<Link to="/inbox" />}>
          {t("core.common.view_all")}
        </Button>
      }
    >
      <ul className="flex flex-col divide-y">
        <li>
          <Link to="/documents" search={{ status: "draft" }} className={rowClass} data-testid="home-open-docs">
            {t("core.home.todo_drafts", { count: fmt.number(d.open_documents) })}
          </Link>
        </li>
        <li>
          <Link to="/cheques" className={rowClass}>
            {t("core.home.todo_cheques", { count: fmt.number(String(cheques.length)) })}
          </Link>
        </li>
        {d.tasks.map((item) => (
          <li key={item.id} className="py-2">
            <InboxLine item={item} />
          </li>
        ))}
      </ul>
    </Panel>
  ) : null;

  const widgets = useHiddenWidgets();
  const cash = (
    <Panel title={t("core.dashboard.cash_and_bank")}>
      <PanelList empty={t("core.common.loading")}>
        {(accounts.data ?? []).map((a) => (
          <li key={a.id}>
            <Link to="/money" className={rowClass}>
              <span className="truncate">{a.name}</span>
              <Amount value={money.amount(a.balance)} unit={fmt.currency(a.balance.unit)} className="font-medium" />
            </Link>
          </li>
        ))}
      </PanelList>
    </Panel>
  );

  return (
    <div className="mx-auto flex w-full max-w-[96rem] flex-col gap-4 p-4 md:p-6">
      <header className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-h1 font-bold" data-testid="home-greeting">
            {d ? t("core.home.greeting", { name: d.user_name }) : t("core.home.title")}
          </h1>
          <p className="text-muted-foreground" data-testid="home-date">
            {d ? t("core.home.today", { date: fmt.date(d.business_date) }) : t("core.common.loading")}
          </p>
        </div>
        <ClockWidget />
      </header>

      {phone ? null : <Tiles />}

      <QueryState
        pending={desk.isPending}
        error={desk.error ? errorText(desk.error) : null}
        onRetry={() => desk.refetch()}
      >
        {d ? (
          phone ? (
            <>
              <PhoneNumbers today={d.business_date} />
              {todo}
              <RecentDocuments rows={docs.data ?? []} limit={5} />
            </>
          ) : (
            <>
              {start.show ? <GettingStarted shortcuts /> : null}
              {homeWidgets.map((w) => (
                <div key={w.id} data-testid={`home-widget-${w.id}`}>
                  <w.component />
                </div>
              ))}
              <ClocksWidget />
              <div className="grid gap-4 xl:grid-cols-3" data-testid="home-dashboard">
                <div className="min-w-0 xl:col-span-2">
                  <GoldChartWidget />
                </div>
                <MetalsWidget />
                <div className="min-w-0 xl:col-span-2">
                  <CurrenciesWidget />
                </div>
                <ChecklistWidget />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {todo}
                {cash}
              </div>
              <RecentDocuments rows={docs.data ?? []} />
              {widgets.hidden.includes("rates") ? null : <RatesWidget onHide={() => widgets.hide("rates")} />}
              {widgets.hidden.includes("support") ? null : <SupportWidget onHide={() => widgets.hide("support")} />}
              {widgets.hidden.includes("mobile") ? null : <MobileWidget onHide={() => widgets.hide("mobile")} />}
              {widgets.hidden.length > 0 ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={widgets.reset}
                  data-testid="home-widgets-reset"
                >
                  {t("core.home.widgets_reset")}
                </Button>
              ) : null}
            </>
          )
        ) : null}
      </QueryState>

      <DraftNote />
    </div>
  );
}

const PHONE_PERIODS = ["today", "month"] as const;

function PhoneNumbers({ today }: { today: string }) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const [period, setPeriod] = useState<"today" | "month">("today");
  const dash = useCoreQuery("core.dashboard.get", {});
  const sales = useCoreQuery("core.invoice.list", { kind: "sale" });
  const x = dash.data;
  if (!x) return null;
  const from = periodStart(today, period, locale);
  const total = sumMoney(
    (sales.data ?? []).filter((i) => i.status === "posted" && i.date >= from && i.date <= today).map((i) => i.total),
    x.cash_and_bank.unit,
  );
  const numbers = [
    { label: "core.dashboard.cash_and_bank", value: x.cash_and_bank, to: "/money", search: {} },
    { label: "core.dashboard.sales", value: total, to: "/sales", search: { from } },
    { label: "core.dashboard.receivables", value: x.receivables, to: "/reports/aged_receivables", search: {} },
  ] as const;
  return (
    <>
      <div className="flex gap-2" role="group" aria-label={t("core.dashboard.period")}>
        {PHONE_PERIODS.map((p) => (
          <Button
            key={p}
            size="sm"
            variant={period === p ? "default" : "outline"}
            aria-pressed={period === p}
            onClick={() => setPeriod(p)}
          >
            {t(`core.period.${p}`)}
          </Button>
        ))}
      </div>
      <ul className="flex flex-col divide-y rounded-xl border bg-card px-4" data-testid="phone-numbers">
        {numbers.map((n) => (
          <li key={n.label}>
            <Link to={n.to} search={n.search} className={rowClass}>
              <span className="text-small text-muted-foreground">{t(n.label)}</span>
              <Amount value={money.amount(n.value)} unit={fmt.currency(n.value.unit)} className="text-h3 font-bold" />
            </Link>
          </li>
        ))}
      </ul>
      <Panel title={t("core.dashboard.cash_flow")}>
        <CashFlowBars rows={x.cash_flow} />
      </Panel>
    </>
  );
}
