import { useFormat, useLocale, useT, type MessageKey } from "@sarbast/i18n";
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
import {
  ArrowLeftRight,
  BadgeDollarSign,
  ClipboardCheck,
  HandCoins,
  PackagePlus,
  ShoppingBag,
  ShoppingCart,
  Wand2,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { ChecklistWidget } from "../home/checklist";
import { ClocksWidget } from "../home/clocks";
import { CurrenciesWidget } from "../home/currencies";
import { CustomizeButton, type DashItem, DashboardGrid } from "../home/dashboard-grid";
import { GoldChartWidget } from "../home/gold-chart";
import { resetHomeLayout } from "../home/layout";
import { MetalsWidget } from "../home/metals";
import { periodStart, useCoreQuery, useErrorText, useMoney } from "../lib";
import { useShop } from "../shop";
import { ShopHome } from "../shop-home/home";
import { Panel } from "../ui";
import { CashFlowBars } from "./dashboard";
import { SampleBanner } from "./sample-banner";
import { useStaffReach } from "./staff";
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
  {
    key: "quickSale",
    command: "new-sale",
    label: "core.action.new_sale",
    icon: ShoppingCart,
    to: "/sales/new",
    search: {},
  },
  {
    key: "quickPurchase",
    command: "new-purchase",
    label: "core.action.new_purchase",
    icon: ShoppingBag,
    to: "/purchases/new",
    search: {},
  },
  {
    key: "quickReceive",
    command: "receive",
    label: "core.action.receive",
    icon: BadgeDollarSign,
    to: "/money",
    search: { new: "receipt" },
  },
  {
    key: "quickPay",
    command: "pay",
    label: "core.action.pay",
    icon: HandCoins,
    to: "/money",
    search: { new: "payment" },
  },
] as const;

function Tiles() {
  const t = useT();
  const navigate = useNavigate();
  // a seller or a storekeeper gets only the tiles their job opens
  const reach = useStaffReach();
  const tiles = TILES.filter((x) => !reach || reach.commands.has(x.command));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || isTypingTarget(e.target)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const tile = tiles.find((x) => matchKey(e, x.key));
      if (!tile) return;
      e.preventDefault();
      navigate({ to: tile.to, search: tile.search });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, tiles]);
  if (!tiles.length) return null;
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="home-tiles">
      {tiles.map((tile) => (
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
          example={t("core.example.note")}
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

/** Bring every hidden home widget of this device back (and the default order and widths). */
export function resetHomeWidgets() {
  resetHomeLayout();
}
/** Currency rates widget (Tahesab currency rates): the rates kept in Settings. */
export function RatesWidget() {
  const t = useT();
  const settings = useCoreQuery("core.settings.get", {});
  const rates = settings.data?.rates ?? [];
  const base = settings.data?.profile.currency ?? "";
  return (
    <Panel title={t("core.home.rates")}>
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
function SupportWidget() {
  const t = useT();
  return (
    <Panel title={t("core.home.support")}>
      <p className="text-muted-foreground">{t("core.home.support_hint")}</p>
      <Link to="/help" className={rowClass} data-testid="home-support">
        {t("core.home.support_open")}
      </Link>
    </Panel>
  );
}
/** Mobile widget (Tahesab mobile widget): open Sarbast on a phone through this address. */
function MobileWidget() {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const address = typeof window === "undefined" ? "" : window.location.origin;
  const copy = () => {
    void navigator.clipboard?.writeText(address).then(() => setCopied(true));
  };
  return (
    <Panel title={t("core.home.mobile")}>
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
/** The Sales & Inventory edition has a home of its own; the others keep theirs. */
export function HomeScreen() {
  const shop = useShop();
  const me = useCoreQuery("core.session.me", {}, shop);
  const reach = useStaffReach();
  if (!shop) return <GoldHome />;
  // wait for the job first, so staff never ask for (or glimpse) the money panels
  if (me.isPending) return null;
  return reach ? <StaffHome /> : <ShopHome shortcuts={<Tiles />} />;
}

function HomeHeader({ name, date, children }: { name?: string; date?: string; children?: ReactNode }) {
  const t = useT();
  const fmt = useFormat();
  return (
    <header className="flex items-start justify-between gap-3">
      <div className="flex flex-col gap-1">
        <h1 className="text-h1 font-bold" data-testid="home-greeting">
          {name ? t("core.home.greeting", { name }) : t("core.home.title")}
        </h1>
        <p className="text-muted-foreground" data-testid="home-date">
          {date ? t("core.home.today", { date: fmt.date(date) }) : t("core.common.loading")}
        </p>
      </div>
      <div className="flex items-center gap-3">
        {children}
        <ClockWidget />
      </div>
    </header>
  );
}

/** The storekeeper's shortcuts: goods only. */
const KEEPER_TILES = [
  { label: "core.action.new_item", icon: PackagePlus, to: "/items", search: { new: "1" } },
  { label: "core.action.stock_count", icon: ClipboardCheck, to: "/stock/count", search: {} },
  { label: "core.nav.transfers", icon: ArrowLeftRight, to: "/stock/transfers", search: {} },
] as const;

function KeeperTiles() {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="home-tiles">
      {KEEPER_TILES.map((tile) => (
        <Button
          key={tile.to}
          variant="outline"
          className="h-auto min-h-touch justify-start gap-2 py-3"
          render={<Link to={tile.to} search={tile.search} />}
        >
          <tile.icon aria-hidden />
          {t(tile.label)}
        </Button>
      ))}
    </div>
  );
}

/** A seller's or storekeeper's desk: their job's shortcuts, on every screen size. */
function StaffHome() {
  const keeper = useStaffReach()?.commands.has("new-item");
  const d = useCoreQuery("core.home.desk", {}).data;
  return (
    <div className="mx-auto flex w-full max-w-[96rem] flex-col gap-4 p-4 md:p-6">
      <HomeHeader name={d?.user_name} date={d?.business_date} />
      {keeper ? <KeeperTiles /> : <Tiles />}
    </div>
  );
}

function GoldHome() {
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
  const parties = useCoreQuery("core.party.list", { kind: "all", born: true });
  useBirthdayAlert(parties.data, d?.business_date);
  useDraftsAlert(d ? Number(d.open_documents) : undefined);
  const start = useStartCard();
  const { enabled, profile } = useModules();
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

  const [editing, setEditing] = useState(false);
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

  const dashItems: DashItem[] = [
    ...homeWidgets.map((w) => ({
      id: `plugin:${w.id}`,
      label: w.titleKey ? t(w.titleKey as MessageKey) : t("core.home.dash.plugin_widget", { name: w.id }),
      width: "full" as const,
      node: (
        <div data-testid={`home-widget-${w.id}`}>
          <w.component />
        </div>
      ),
    })),
    { id: "clocks", label: t("core.home.clocks.title"), width: "full", node: <ClocksWidget /> },
    { id: "gold_chart", label: t("core.home.gold.title"), width: "l", node: <GoldChartWidget /> },
    { id: "metals", label: t("core.home.metals.title"), width: "s", node: <MetalsWidget /> },
    { id: "currencies", label: t("core.home.currencies.title"), width: "l", node: <CurrenciesWidget /> },
    { id: "checklist", label: t("core.home.checklist.title"), width: "s", node: <ChecklistWidget /> },
    ...(todo ? [{ id: "todo", label: t("core.home.tasks"), width: "m" as const, node: todo }] : []),
    { id: "cash", label: t("core.dashboard.cash_and_bank"), width: "m", node: cash },
    { id: "recent", label: t("core.home.recent"), width: "full", node: <RecentDocuments rows={docs.data ?? []} /> },
    { id: "rates", label: t("core.home.rates"), width: "s", node: <RatesWidget /> },
    { id: "support", label: t("core.home.support"), width: "s", node: <SupportWidget /> },
    { id: "mobile", label: t("core.home.mobile"), width: "s", node: <MobileWidget /> },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[96rem] flex-col gap-4 p-4 md:p-6">
      <HomeHeader name={d?.user_name} date={d?.business_date}>
        {phone ? null : <CustomizeButton editing={editing} onToggle={() => setEditing((v) => !v)} />}
      </HomeHeader>

      {phone ? null : <Tiles />}
      {profile?.id === "inventory" ? (
        <Button variant="outline" className="self-start max-md:min-h-11" render={<Link to="/smart" />}>
          <Wand2 aria-hidden />
          {t("core.nav.smart")}
        </Button>
      ) : null}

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
              <SampleBanner />
              {start.show ? <GettingStarted shortcuts /> : null}
              <DashboardGrid items={dashItems} editing={editing} />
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
