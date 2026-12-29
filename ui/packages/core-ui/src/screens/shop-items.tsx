import { decCmp, type ItemQuery, type ShopItem } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Checkbox,
  EmptyState,
  Input,
  QueryState,
  StatCard,
  StatusChip,
  ToggleGroup,
  ToggleGroupItem,
  useToast,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeftRight, Boxes, ClipboardCheck, PackagePlus, Printer, Tags, Truck } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { useUnitName } from "../shop";
import { Panel, Screen, SelectField } from "../ui";
import { ItemPanel } from "./item-panel";
import { Pager, Picture } from "./shop-common";
import { ShopJournal } from "./shop-journal";
import { useStaffReach } from "./staff";

const PAGE = 50;
type Stock = NonNullable<ItemQuery["stock"]> | "all" | "hidden";

const counted = (i: ShopItem) => i.tracked !== false;
const isLow = (i: ShopItem) =>
  counted(i) && decCmp(i.reorder_level, "0") > 0 && decCmp(i.on_hand, i.reorder_level) <= 0;

/** The goods of the shop: found by name, code or barcode, a page at a time. */
export function ShopItemsScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const address = useSearch({ strict: false }) as { new?: string; stock?: string };
  const [search, setSearch] = useState("");
  const [stock, setStock] = useState<Stock>(address.stock === "low" ? "low" : "all");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<NonNullable<ItemQuery["sort"]>>("name");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [creatingState, setCreating] = useState(false);
  const creating = creatingState || Boolean(address.new);
  const typed = useDeferredValue(search);
  const assign = useCoreMutation("core.barcode.assign");
  const list = useCoreQuery("core.item.query", {
    search: typed.trim() || undefined,
    category: category === "all" ? undefined : category,
    stock: stock === "all" || stock === "hidden" ? undefined : stock,
    visibility: stock === "hidden" ? "hidden" : "active",
    sort,
    page,
    page_size: PAGE,
  });
  const rows = list.data?.rows ?? [];
  const reach = useStaffReach();
  const canBarcode = !reach || reach.commands.has("barcode-manager");
  const canAdd = !reach || reach.commands.has("new-item");
  const close = () => {
    setCreating(false);
    if (address.new) navigate({ to: "/items", search: {}, replace: true });
  };
  const restart = () => setPage(1);
  const pick = (id: string, on: boolean) => setPicked((x) => (on ? [...x, id] : x.filter((y) => y !== id)));
  const open = (id: string) => navigate({ to: "/items/$id", params: { id } });
  const labels = () => navigate({ to: "/labels", search: { items: picked.join(",") } });

  const stockOf = (r: (typeof rows)[number]) =>
    counted(r) ? (
      <span className="inline-flex flex-wrap items-center justify-end gap-1">
        {isLow(r) ? <AlertTriangle aria-label={t("core.item.low")} className="size-3.5 text-warning" /> : null}
        <Amount value={fmt.number(r.on_hand)} tone={isLow(r) ? "warning" : "neutral"} />
        <span className="text-caption text-muted-foreground">{unitName(r)}</span>
      </span>
    ) : (
      <StatusChip tone="neutral">{t(r.service ? "core.item.service_short" : "core.item.untracked")}</StatusChip>
    );

  return (
    <Screen
      title={t("core.item.title")}
      description={t("core.item.description")}
      actions={
        <>
          {reach ? null : (
            <>
              <Button variant="outline" render={<Link to="/order" />}>
                <Truck aria-hidden />
                {t("core.order.title")}
              </Button>
              <Button variant="outline" render={<Link to="/prices" />}>
                <Tags aria-hidden />
                {t("core.price.title")}
              </Button>
            </>
          )}
          {canBarcode ? (
            <Button variant="outline" onClick={labels} data-testid="item-labels">
              <Printer aria-hidden />
              {t("core.label.title")}
            </Button>
          ) : null}
          {canAdd ? (
            <Button onClick={() => setCreating(true)} data-testid="item-new">
              <PackagePlus aria-hidden />
              {t("core.item.new")}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="grid items-end gap-2 md:grid-cols-[minmax(0,1fr)_14rem_14rem]">
        <Input
          type="search"
          className="h-11"
          aria-label={t("core.item.search")}
          placeholder={t("core.item.search")}
          value={search}
          data-testid="item-search"
          onChange={(e) => {
            setSearch(e.target.value);
            restart();
          }}
          onKeyDown={(e) => {
            const only = rows.length === 1 ? rows[0] : undefined;
            if (e.key === "Enter" && only) open(only.id);
          }}
        />
        <SelectField
          label={t("core.item.category")}
          value={category}
          onChange={(v) => {
            setCategory(v);
            restart();
          }}
          options={[
            { value: "all", label: t("core.item.all_categories") },
            ...(list.data?.categories ?? []).map((c) => ({ value: c, label: c })),
          ]}
        />
        <SelectField
          label={t("core.item.sort")}
          value={sort}
          onChange={(v) => {
            setSort(v as NonNullable<ItemQuery["sort"]>);
            restart();
          }}
          options={(["name", "code", "stock", "price"] as const).map((s) => ({
            value: s,
            label: t(`core.item.sort_by.${s}`),
          }))}
        />
      </div>
      <ToggleGroup
        value={[stock]}
        onValueChange={(v) => {
          setStock((v[0] as Stock | undefined) ?? "all");
          restart();
        }}
        aria-label={t("core.item.stock_filter")}
        variant="outline"
        className="flex-wrap"
      >
        <ToggleGroupItem value="all">{t("core.item.all")}</ToggleGroupItem>
        <ToggleGroupItem value="low" data-testid="item-filter-low">
          {t("core.item.low")}
          {list.data?.low ? ` (${fmt.number(list.data.low)})` : null}
        </ToggleGroupItem>
        <ToggleGroupItem value="out">{t("core.item.out")}</ToggleGroupItem>
        <ToggleGroupItem value="hidden">{t("core.item.hidden")}</ToggleGroupItem>
      </ToggleGroup>
      {picked.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted p-2" data-testid="item-picked">
          <span className="text-small">{t("core.item.picked", { count: fmt.number(picked.length) })}</span>
          <Button size="sm" variant="outline" onClick={labels}>
            {t("core.label.print_these")}
          </Button>
          {canBarcode ? (
            <Button
              size="sm"
              variant="outline"
              disabled={assign.isPending}
              onClick={() =>
                assign.mutate(
                  { ids: [...picked] },
                  {
                    onSuccess: (r) =>
                      toast.add({
                        title: t("core.label.assigned", { count: fmt.number(r.assigned) }),
                        type: "success",
                      }),
                    onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                  },
                )
              }
            >
              {t("core.label.assign")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
            {t("core.common.cancel")}
          </Button>
        </div>
      ) : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {rows.length === 0 ? (
          <EmptyState
            title={t(search || stock !== "all" || category !== "all" ? "core.item.none_found" : "core.item.empty")}
          />
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card" data-testid="item-table">
            <table className="w-full table-fixed text-small">
              <caption className="sr-only">{t("core.item.title")}</caption>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t first:border-t-0 hover:bg-muted">
                    <td className="hidden w-11 p-0 text-center md:table-cell">
                      {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is the control */}
                      <label className="grid size-11 cursor-pointer place-items-center">
                        <Checkbox
                          checked={picked.includes(r.id)}
                          onCheckedChange={(v) => pick(r.id, v === true)}
                          aria-label={t("core.item.pick_one", { name: r.name })}
                        />
                      </label>
                    </td>
                    <td className="p-2">
                      <Link to="/items/$id" params={{ id: r.id }} className="flex min-h-11 items-center gap-3">
                        <Picture url={r.picture} />
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate font-medium">{r.name}</span>
                          <span className="truncate text-caption text-muted-foreground">
                            <bdi dir="ltr">{r.code}</bdi>
                            {r.category ? ` · ${r.category}` : null}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="hidden p-2 text-end md:table-cell md:w-40">{stockOf(r)}</td>
                    <td className="w-28 p-2 text-end md:w-44">
                      <Amount value={money.amount(r.price)} className="font-medium" />
                      <div className="md:hidden">{stockOf(r)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} size={PAGE} total={list.data?.total ?? 0} onChange={setPage} />
      </QueryState>
      {creating ? <ItemPanel onClose={close} onCreated={(i) => open(i.id)} /> : null}
    </Screen>
  );
}

/** How many goods running low the stock page names before sending on to the order page. */
const LOW_SHOWN = 9;

/** The shop's stock at a glance: what is running low, and every movement. */
export function ShopStockScreen() {
  const t = useT();
  const fmt = useFormat();
  const all = useCoreQuery("core.item.query", { page_size: 1 });
  const low = useCoreQuery("core.item.query", { stock: "low", sort: "stock", page_size: LOW_SHOWN });
  const moves = useCoreQuery("core.stock.journal", { page_size: 1 });
  const stat = (n: number | undefined, warn = false) => (
    <Amount value={fmt.number(n ?? 0)} tone={warn && n ? "warning" : "neutral"} />
  );

  return (
    <Screen
      title={t("core.stock.title")}
      description={t("core.stock.description")}
      actions={
        <>
          <Button variant="outline" render={<Link to="/order" />}>
            <Truck aria-hidden />
            {t("core.order.title")}
          </Button>
          <Button variant="outline" render={<Link to="/stock/count" />}>
            <ClipboardCheck aria-hidden />
            {t("core.nav.stock_count")}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-3">
        <StatCard label={t("core.stock.items")} icon={Boxes} value={stat(all.data?.total)} />
        <StatCard label={t("core.stock.low")} icon={AlertTriangle} value={stat(low.data?.total, true)} />
        <StatCard label={t("core.stock.moves_count")} icon={ArrowLeftRight} value={stat(moves.data?.total)} />
      </div>
      {low.data?.rows.length ? (
        <Panel title={t("core.stock.low_title")} testId="stock-low">
          <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {low.data.rows.map((i) => (
              <li key={i.id}>
                <Link
                  to="/items/$id"
                  params={{ id: i.id }}
                  className="flex min-h-11 items-center justify-between gap-2 rounded-lg border p-2 text-small hover:bg-muted"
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
      <ShopJournal testId="stock-moves" />
    </Screen>
  );
}
