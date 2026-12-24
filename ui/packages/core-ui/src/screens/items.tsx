import { decCmp, decNeg, decSub, intStr, type Item, type Money, type StockMove } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  EmptyState,
  QueryState,
  StatCard,
  StatusChip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Boxes, ClipboardCheck, PackagePlus, Pencil } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useCoreQuery, useErrorText, useMoney } from "../lib";
import { Facts, Panel, Screen } from "../ui";
import { ItemPanel } from "./item-panel";

/** How many moves `core.stock.moves` returns at most. */
const MOVES_LIMIT = 80;

function isLow(i: Item): boolean {
  return decCmp(i.on_hand, i.reorder_level) <= 0;
}

function KindChip({ kind }: { kind: StockMove["kind"] }) {
  const t = useT();
  return (
    <StatusChip tone={kind === "in" ? "profit" : kind === "out" ? "loss" : "warning"}>
      {t(`core.stock.kind.${kind}`)}
    </StatusChip>
  );
}

/** The list pane: search, category and stock filters, one compact row per item. */
function ItemList({ activeId, stock }: { activeId?: string; stock?: string }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const list = useCoreQuery("core.item.list", {});
  const categories = [...new Set((list.data ?? []).map((i) => i.category).filter(Boolean))];

  const columns: DataColumn<Item>[] = [
    {
      id: "name",
      header: t("core.item.name"),
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium">{r.name}</span>
          <bdi dir="ltr" className="self-start text-caption text-muted-foreground">
            {r.code}
          </bdi>
        </span>
      ),
      sortValue: (r) => r.name,
    },
    {
      id: "on_hand",
      header: t("core.item.on_hand"),
      align: "end",
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          {isLow(r) ? <AlertTriangle aria-label={t("core.item.low")} className="size-3.5 text-warning" /> : null}
          <Amount value={fmt.number(r.on_hand)} tone={isLow(r) ? "warning" : "neutral"} />
          <span className="text-caption text-muted-foreground">{t(`core.unit.${r.unit}`)}</span>
        </span>
      ),
      sortValue: (r) => Number(r.on_hand),
    },
    {
      id: "price",
      header: t("core.item.price"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.price)} />,
      sortValue: (r) => money.key(r.price),
    },
  ];

  return (
    <QueryState
      pending={list.isPending}
      error={list.error ? errorText(list.error) : null}
      onRetry={() => list.refetch()}
      rows={8}
    >
      <DataTable
        testId="item-table"
        viewKey="items"
        initialFacets={stock ? { stock } : {}}
        caption={t("core.item.title")}
        columns={columns}
        rows={list.data ?? []}
        rowId={(r) => r.id}
        activeId={activeId}
        pageSize={50}
        searchText={(r) => `${r.name} ${r.code} ${r.barcode} ${r.category}`}
        filters={[
          {
            id: "category",
            label: t("core.item.category"),
            value: (r) => r.category,
            options: categories.map((c) => ({ value: c, label: c })),
          },
          {
            id: "stock",
            label: t("core.item.stock_filter"),
            value: (r) => (isLow(r) ? "low" : "ok"),
            options: [
              { value: "low", label: t("core.item.low") },
              { value: "ok", label: t("core.item.in_stock") },
            ],
          },
          {
            id: "visibility",
            label: t("core.item.visibility"),
            value: (r) => (r.active ? "shown" : "hidden"),
            options: [
              { value: "shown", label: t("core.item.shown") },
              { value: "hidden", label: t("core.item.hidden") },
            ],
          },
        ]}
        initialSort={{ id: "name", desc: false }}
        onRowClick={(r) => navigate({ to: "/items/$id", params: { id: r.id } })}
        rowMenu={(r) => [
          { label: t("core.common.open"), onRun: () => navigate({ to: "/items/$id", params: { id: r.id } }) },
          { label: t("core.common.copy_code"), onRun: () => void navigator.clipboard?.writeText(r.code) },
        ]}
        emptyText={t("core.item.empty")}
      />
    </QueryState>
  );
}

/** List and detail side by side; narrow screens show one of the two. */
function ItemSplit({ activeId, stock, children }: { activeId?: string; stock?: string; children: ReactNode }) {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[26rem_minmax(0,1fr)]">
      <div className={activeId ? "hidden lg:block" : "min-w-0"}>
        <ItemList activeId={activeId} stock={stock} />
      </div>
      <div className={activeId ? "flex min-w-0 flex-col gap-4" : "hidden min-w-0 lg:block"}>{children}</div>
    </div>
  );
}

function NewItemButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <Button onClick={onClick} data-testid="item-new">
      <PackagePlus aria-hidden />
      {t("core.item.new")}
    </Button>
  );
}

/** Products and services: the list, with the detail pane waiting for a pick. */
export function ItemsScreen() {
  const t = useT();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { new?: string; stock?: string };
  const [creatingState, setCreating] = useState(false);
  const creating = creatingState || Boolean(search.new);
  const close = () => {
    setCreating(false);
    if (search.new) navigate({ to: "/items", search: {}, replace: true });
  };

  return (
    <Screen
      title={t("core.item.title")}
      description={t("core.item.description")}
      actions={<NewItemButton onClick={() => setCreating(true)} />}
    >
      <ItemSplit stock={search.stock}>
        <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">{t("core.item.pick")}</p>
      </ItemSplit>
      {creating ? (
        <ItemPanel onClose={close} onCreated={(i) => navigate({ to: "/items/$id", params: { id: i.id } })} />
      ) : null}
    </Screen>
  );
}

type Row = StockMove & { delta: string; balance: string };

/** The item's movements, newest first, with the balance after each one (Kardex). */
function Kardex({ item }: { item: Item }) {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const moves = useCoreQuery("core.stock.moves", {});

  // Balances are walked back from the stock on hand, so they stay true for a partial history.
  const rows = (moves.data ?? [])
    .filter((m) => m.item_id === item.id)
    .sort((a, b) => b.date.localeCompare(a.date))
    .reduce<Row[]>((newer, m) => {
      const size = m.qty.replace(/^-/, "");
      const delta = m.kind === "adjust" ? m.qty : m.kind === "out" ? decNeg(size) : size;
      const next = newer.at(-1);
      newer.push({ ...m, delta, balance: next ? decSub(next.balance, next.delta) : item.on_hand });
      return newer;
    }, []);

  const columns: DataColumn<Row>[] = [
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date) },
    { id: "doc", header: t("core.invoice.number"), cell: (r) => <bdi dir="ltr">{r.doc_no}</bdi> },
    { id: "kind", header: t("core.money.kind"), cell: (r) => <KindChip kind={r.kind} /> },
    {
      id: "qty",
      header: t("core.invoice.qty"),
      align: "end",
      cell: (r) => (
        <bdi dir="ltr" className={r.delta.startsWith("-") ? "text-loss" : "text-profit"}>
          {r.delta.startsWith("-") ? "" : "+"}
          {fmt.number(r.delta)}
        </bdi>
      ),
    },
    {
      id: "balance",
      header: t("core.item.balance_after"),
      align: "end",
      cell: (r) => <Amount value={fmt.number(r.balance)} className="font-medium" />,
    },
  ];

  return (
    <QueryState
      pending={moves.isPending}
      error={moves.error ? errorText(moves.error) : null}
      onRetry={() => moves.refetch()}
      rows={4}
    >
      <DataTable
        testId="item-moves"
        viewKey="item-moves"
        caption={t("core.item.moves")}
        columns={columns}
        rows={rows}
        rowId={(r) => r.id}
        emptyText={t("core.stock.empty")}
      />
      {(moves.data?.length ?? 0) >= MOVES_LIMIT ? (
        <p className="text-caption text-muted-foreground">
          {t("core.item.moves_limited", { count: fmt.number(MOVES_LIMIT) })}
        </p>
      ) : null}
    </QueryState>
  );
}

/** One item: stock and price at a glance, then its movements, prices and details. */
export function ItemScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const list = useCoreQuery("core.item.list", {});
  const item = list.data?.find((i) => i.id === id);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState("moves");

  const margin: Money | null =
    item && item.price.unit === item.cost.unit
      ? { ...item.price, minor: intStr((BigInt(item.price.minor) - BigInt(item.cost.minor)).toString()) }
      : null;
  const none = t("core.common.none");

  return (
    <Screen
      title={item?.name ?? t("core.item.title")}
      description={item ? <bdi dir="ltr">{item.code}</bdi> : undefined}
      actions={
        <>
          {item ? (
            <Button variant="outline" onClick={() => setEditing(true)} data-testid="item-edit">
              <Pencil aria-hidden />
              {t("core.item.edit")}
            </Button>
          ) : null}
          <NewItemButton onClick={() => setCreating(true)} />
        </>
      }
    >
      <ItemSplit activeId={id}>
        <Button variant="ghost" size="sm" className="self-start lg:hidden" render={<Link to="/items" />}>
          <ArrowLeft aria-hidden className="rtl:rotate-180" />
          {t("core.item.back")}
        </Button>
        <QueryState
          pending={list.isPending}
          error={list.error ? errorText(list.error) : null}
          onRetry={() => list.refetch()}
          rows={6}
        >
          {item ? (
            <>
              <Panel testId="item-summary">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-small text-muted-foreground">{t("core.item.on_hand")}</span>
                    <span className="inline-flex items-baseline gap-1.5">
                      <Amount
                        value={fmt.number(item.on_hand)}
                        tone={isLow(item) ? "warning" : "neutral"}
                        className="text-h3"
                      />
                      <span className="text-muted-foreground">{t(`core.unit.${item.unit}`)}</span>
                    </span>
                  </div>
                  {item.active ? null : <StatusChip tone="neutral">{t("core.item.hidden")}</StatusChip>}
                  {isLow(item) ? <StatusChip tone="warning">{t("core.item.low")}</StatusChip> : null}
                </div>
              </Panel>
              <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
                <TabsList>
                  <TabsTrigger value="moves">{t("core.item.moves")}</TabsTrigger>
                  <TabsTrigger value="prices">{t("core.item.prices")}</TabsTrigger>
                  <TabsTrigger value="info">{t("core.item.info")}</TabsTrigger>
                </TabsList>
                <TabsContent value="moves">
                  <Kardex key={item.id} item={item} />
                </TabsContent>
                <TabsContent value="prices">
                  <Panel>
                    <Facts
                      items={[
                        { label: t("core.item.price"), value: <Amount value={money.amount(item.price)} /> },
                        { label: t("core.item.cost"), value: <Amount value={money.amount(item.cost)} /> },
                        {
                          label: t("core.item.margin"),
                          value: margin ? <Amount value={money.amount(margin)} /> : none,
                        },
                      ]}
                    />
                  </Panel>
                </TabsContent>
                <TabsContent value="info">
                  <Panel>
                    <Facts
                      items={[
                        { label: t("core.item.code"), value: <bdi dir="ltr">{item.code}</bdi> },
                        { label: t("core.item.category"), value: item.category || none },
                        { label: t("core.item.unit"), value: t(`core.unit.${item.unit}`) },
                        { label: t("core.item.reorder_level"), value: fmt.number(item.reorder_level) },
                        {
                          label: t("core.item.barcode"),
                          value: item.barcode ? <bdi dir="ltr">{item.barcode}</bdi> : none,
                        },
                      ]}
                    />
                  </Panel>
                </TabsContent>
              </Tabs>
            </>
          ) : (
            <EmptyState title={t("core.item.missing")} />
          )}
        </QueryState>
      </ItemSplit>
      {editing && item ? <ItemPanel key={item.id} item={item} onClose={() => setEditing(false)} /> : null}
      {creating ? (
        <ItemPanel
          onClose={() => setCreating(false)}
          onCreated={(i) => navigate({ to: "/items/$id", params: { id: i.id } })}
        />
      ) : null}
    </Screen>
  );
}

/** Stock overview: value, low-stock list and the movement journal. */
export function StockScreen() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const items = useCoreQuery("core.item.list", {});
  const moves = useCoreQuery("core.stock.moves", {});
  const low = (items.data ?? []).filter(isLow);

  const columns: DataColumn<StockMove>[] = [
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "item",
      header: t("core.invoice.item"),
      cell: (r) => <span className="font-medium">{r.item_name}</span>,
      sortValue: (r) => r.item_name,
    },
    {
      id: "doc",
      header: t("core.invoice.number"),
      cell: (r) => <bdi dir="ltr">{r.doc_no}</bdi>,
      sortValue: (r) => r.doc_no,
    },
    {
      id: "kind",
      header: t("core.money.kind"),
      cell: (r) => <KindChip kind={r.kind} />,
      sortValue: (r) => r.kind,
    },
    {
      id: "qty",
      header: t("core.invoice.qty"),
      align: "end",
      cell: (r) => <Amount value={fmt.number(r.qty)} tone={r.qty.startsWith("-") ? "loss" : "neutral"} />,
      sortValue: (r) => Number(r.qty),
    },
  ];

  return (
    <Screen title={t("core.stock.title")} description={t("core.stock.description")}>
      <QueryState
        pending={items.isPending}
        error={items.error ? errorText(items.error) : null}
        onRetry={() => items.refetch()}
        rows={2}
      >
        <div className="grid gap-3 md:grid-cols-3">
          <StatCard
            label={t("core.stock.items")}
            icon={Boxes}
            value={<Amount value={fmt.number(items.data?.length ?? 0)} />}
          />
          <StatCard
            label={t("core.stock.low")}
            icon={AlertTriangle}
            value={<Amount value={fmt.number(low.length)} tone={low.length ? "warning" : "neutral"} />}
          />
          <StatCard
            label={t("core.stock.moves_count")}
            icon={ClipboardCheck}
            value={<Amount value={fmt.number(moves.data?.length ?? 0)} />}
          />
        </div>
        {low.length > 0 ? (
          <Panel title={t("core.stock.low_title")} testId="stock-low">
            <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {low.map((i) => (
                <li key={i.id}>
                  <Link
                    to="/items/$id"
                    params={{ id: i.id }}
                    className="flex items-center justify-between gap-2 rounded-lg border p-2 text-small hover:bg-muted"
                  >
                    <span className="truncate font-medium">{i.name}</span>
                    <span className="text-muted-foreground">
                      <Amount value={fmt.number(i.on_hand)} tone="warning" /> /{" "}
                      <Amount value={fmt.number(i.reorder_level)} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
      </QueryState>
      <QueryState
        pending={moves.isPending}
        error={moves.error ? errorText(moves.error) : null}
        onRetry={() => moves.refetch()}
        rows={6}
      >
        <DataTable
          testId="stock-moves"
          viewKey="stock-moves"
          caption={t("core.stock.moves")}
          columns={columns}
          rows={moves.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.item_name} ${r.doc_no}`}
          filters={[
            {
              id: "kind",
              label: t("core.money.kind"),
              value: (r) => r.kind,
              options: (["in", "out", "adjust"] as const).map((k) => ({ value: k, label: t(`core.stock.kind.${k}`) })),
            },
          ]}
          initialSort={{ id: "date", desc: true }}
          emptyText={t("core.stock.empty")}
        />
      </QueryState>
    </Screen>
  );
}
