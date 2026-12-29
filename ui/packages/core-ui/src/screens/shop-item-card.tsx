import { type ItemCard, type ItemTrade, type Money } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  EmptyState,
  QueryState,
  StatusChip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeft, Pencil, Printer, SlidersHorizontal, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { useUnitName, warehouseName } from "../shop";
import { Facts, FormDialog, Panel, Screen } from "../ui";
import { ItemPanel } from "./item-panel";
import { Picture, usePriceNames } from "./shop-common";
import { ShopJournal } from "./shop-journal";
import { useStaffReach } from "./staff";
import { AdjustDialog } from "./warehouses";

/** Profit on the sale price, in tenths of a percent kept exact. */
function marginOf(price: Money, cost: Money): { amount: Money; percent: string } | null {
  if (price.unit !== cost.unit || BigInt(cost.minor) <= 0n || BigInt(price.minor) <= 0n) return null;
  const gain = BigInt(price.minor) - BigInt(cost.minor);
  const tenths = Number((gain * 1000n) / BigInt(price.minor));
  return { amount: { unit: price.unit, minor: gain.toString() as Money["minor"] }, percent: String(tenths / 10) };
}

function Big({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-caption text-muted-foreground">{label}</span>
      <span className="text-h3">{children}</span>
    </div>
  );
}

function TradeLine({ trade }: { trade: ItemTrade }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  return (
    <li>
      <Link
        to={trade.kind.startsWith("sale") ? "/sales/$id" : "/purchases/$id"}
        params={{ id: trade.invoice_id }}
        className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2 hover:bg-muted"
      >
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">{trade.party_name}</span>
          <span className="text-caption text-muted-foreground">
            {t(`core.item.trade.${trade.kind}`)} <bdi dir="ltr">{trade.number}</bdi> · {fmt.date(trade.date)}
          </span>
        </span>
        <span className="text-end">
          {fmt.number(trade.qty)} × <Amount value={money.amount(trade.price)} />
        </span>
      </Link>
    </li>
  );
}

function Card({ item }: { item: ItemCard }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const unitName = useUnitName();
  const reach = useStaffReach();
  const keepsGoods = !reach || reach.commands.has("new-item");
  const [tab, setTab] = useState("moves");
  const names = usePriceNames();
  const counted = item.tracked !== false;
  const margin = marginOf(item.price, item.cost);
  const none = t("core.common.none");
  const amount = (m: Money | null | undefined) => (m ? <Amount value={money.amount(m)} /> : none);
  const day = (x: ItemTrade | null) =>
    x ? (
      <span className="flex flex-col">
        <Amount value={money.amount(x.price)} />
        <span className="text-caption text-muted-foreground">{fmt.date(x.date)}</span>
      </span>
    ) : (
      none
    );

  return (
    <>
      <Panel testId="item-summary">
        <div className="flex flex-wrap items-center gap-4">
          <Picture url={item.picture} className="size-24" />
          <div className="grid flex-1 grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {counted ? (
              <Big label={t("core.item.on_hand")}>
                <Amount value={fmt.number(item.on_hand)} />{" "}
                <span className="text-small text-muted-foreground">{unitName(item)}</span>
              </Big>
            ) : null}
            <Big label={t("core.item.price")}>{amount(item.price)}</Big>
            {BigInt(item.cost.minor) > 0n ? <Big label={t("core.item.cost")}>{amount(item.cost)}</Big> : null}
            {margin ? (
              <Big label={t("core.item.margin")}>
                <Amount value={money.amount(margin.amount)} />{" "}
                <bdi dir="ltr" className="text-small text-muted-foreground">
                  {fmt.number(margin.percent)}%
                </bdi>
              </Big>
            ) : null}
            {reach ? null : <Big label={t("core.item.last_buy")}>{day(item.last_buy)}</Big>}
            <Big label={t("core.item.last_sale")}>{day(item.last_sale)}</Big>
          </div>
        </div>
        {item.active ? null : <StatusChip tone="neutral">{t("core.item.hidden")}</StatusChip>}
        {counted && item.stock.length > 1 ? (
          <ul className="flex flex-wrap gap-2" data-testid="item-stock">
            {item.stock.map((s) => (
              <li key={s.warehouse_id} className="rounded-lg border px-3 py-1 text-small">
                {warehouseName({ name: s.warehouse_name }, t)}: <strong>{fmt.number(s.on_hand)}</strong>
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>
      <Tabs value={keepsGoods || tab !== "moves" ? tab : "trade"} onValueChange={(v) => setTab(String(v))}>
        <TabsList className="max-w-full overflow-x-auto">
          {keepsGoods ? <TabsTrigger value="moves">{t("core.item.moves")}</TabsTrigger> : null}
          <TabsTrigger value="trade">{t("core.item.in_invoices")}</TabsTrigger>
          <TabsTrigger value="prices">{t("core.item.prices")}</TabsTrigger>
          <TabsTrigger value="info">{t("core.item.info")}</TabsTrigger>
        </TabsList>
        <TabsContent value="moves">
          <ShopJournal itemId={item.id} testId="item-moves" />
        </TabsContent>
        <TabsContent value="trade">
          <div className="grid gap-3 xl:grid-cols-2">
            <Panel title={t("core.item.in_invoices")} testId="item-invoices">
              {item.invoices.length ? (
                <ul className="divide-y">
                  {item.invoices.map((x, n) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: one invoice may carry the item twice
                    <TradeLine key={`${x.invoice_id}-${n}`} trade={x} />
                  ))}
                </ul>
              ) : (
                <EmptyState title={t("core.item.no_invoices")} />
              )}
            </Panel>
            <Panel title={t("core.item.buyers")} testId="item-buyers">
              {item.buyers.length ? (
                <ul className="divide-y">
                  {item.buyers.map((b) => (
                    <li key={b.party_id}>
                      <Link
                        to="/contacts/$id"
                        params={{ id: b.party_id }}
                        className="flex min-h-11 items-center justify-between gap-2 hover:bg-muted"
                      >
                        <span className="font-medium">{b.name}</span>
                        <span className="text-small text-muted-foreground">
                          {fmt.number(b.qty)} {unitName(item)} · {fmt.date(b.date)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={t("core.item.no_buyers")} />
              )}
            </Panel>
          </div>
        </TabsContent>
        <TabsContent value="prices">
          <Panel>
            <Facts
              items={[
                { label: t("core.item.price"), value: amount(item.price) },
                { label: names.wholesale, value: amount(item.wholesale_price) },
                { label: names.colleague, value: amount(item.colleague_price) },
                ...(item.pack
                  ? [
                      {
                        label: t("core.item.pack_of", {
                          pack: item.pack.label || t("core.item.pack_label"),
                          size: fmt.number(item.pack.size),
                          unit: unitName(item),
                        }),
                        value: amount(item.pack.price),
                      },
                    ]
                  : []),
              ]}
            />
          </Panel>
          {item.price_history.length ? (
            <Panel title={t("core.price.history")} testId="price-history" className="mt-3">
              <ul className="divide-y text-small">
                {item.price_history.map((h, n) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two changes of one day may read the same
                  <li key={n} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-muted-foreground">
                      {fmt.date(h.date)} · {names[h.list]}
                    </span>
                    <span>
                      {amount(h.old)} → {amount(h.new)}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </TabsContent>
        <TabsContent value="info">
          <Panel>
            <Facts
              items={[
                { label: t("core.item.code"), value: <bdi dir="ltr">{item.code}</bdi> },
                { label: t("core.item.category"), value: item.category || none },
                { label: t("core.item.unit"), value: unitName(item) },
                { label: t("core.item.reorder_level"), value: fmt.number(item.reorder_level) },
                { label: t("core.item.barcode"), value: item.barcode ? <bdi dir="ltr">{item.barcode}</bdi> : none },
                ...(item.tax_rate ? [{ label: t("core.item.tax_rate"), value: `${fmt.number(item.tax_rate)}%` }] : []),
                ...(item.description ? [{ label: t("core.item.note"), value: item.description }] : []),
              ]}
            />
          </Panel>
        </TabsContent>
      </Tabs>
    </>
  );
}

/** One item of the shop: what it is, where it is, what it earns and where it went. */
export function ShopItemScreen() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const found = useCoreQuery("core.item.get", { id });
  const remove = useCoreMutation("core.item.delete");
  const item = found.data;
  const [open, setOpen] = useState<"edit" | "adjust" | "delete" | null>(null);
  const close = () => setOpen(null);
  const reach = useStaffReach();
  // a seller looks goods up; whoever keeps the goods also changes them
  const keepsGoods = !reach || reach.commands.has("new-item");

  return (
    <Screen
      title={item?.name ?? t("core.item.title")}
      description={item ? <bdi dir="ltr">{item.code}</bdi> : undefined}
      actions={
        item ? (
          <>
            {keepsGoods ? (
              <Button variant="outline" onClick={() => setOpen("edit")} data-testid="item-edit">
                <Pencil aria-hidden />
                {t("core.item.edit")}
              </Button>
            ) : null}
            {!keepsGoods || item.tracked === false ? null : (
              <Button variant="outline" onClick={() => setOpen("adjust")} data-testid="item-adjust">
                <SlidersHorizontal aria-hidden />
                {t("core.adjust.title")}
              </Button>
            )}
            <Button variant="outline" onClick={() => navigate({ to: "/labels", search: { items: item.id } })}>
              <Printer aria-hidden />
              {t("core.label.title")}
            </Button>
            {reach ? null : (
              <Button variant="ghost" onClick={() => setOpen("delete")} data-testid="item-delete">
                <Trash2 aria-hidden />
                {t("core.item.delete")}
              </Button>
            )}
          </>
        ) : null
      }
    >
      <Button variant="ghost" size="sm" className="self-start" render={<Link to="/items" />}>
        <ArrowLeft aria-hidden className="rtl:rotate-180" />
        {t("core.item.back")}
      </Button>
      <QueryState
        pending={found.isPending}
        error={found.error ? errorText(found.error) : null}
        onRetry={() => found.refetch()}
        rows={6}
      >
        {item ? <Card key={item.id} item={item} /> : <EmptyState title={t("core.item.missing")} />}
      </QueryState>
      {open === "edit" && item ? <ItemPanel key={item.id} item={item} onClose={close} /> : null}
      {open === "adjust" && item ? <AdjustDialog item={item} onClose={close} /> : null}
      {open === "delete" && item ? (
        <FormDialog
          open
          onOpenChange={(o) => !o && close()}
          title={t("core.item.delete_title", { name: item.name })}
          submitLabel={t("core.item.delete")}
          pending={remove.isPending}
          testId="delete-dialog"
          onSubmit={() =>
            remove.mutate(
              { id: item.id },
              {
                onSuccess: () => {
                  toast.add({ title: t("core.item.deleted"), type: "success" });
                  navigate({ to: "/items", replace: true });
                },
                onError: (e) => {
                  toast.add({ title: errorText(e), type: "error" });
                  close();
                },
              },
            )
          }
        >
          <p>{t("core.item.delete_hint")}</p>
        </FormDialog>
      ) : null}
    </Screen>
  );
}
