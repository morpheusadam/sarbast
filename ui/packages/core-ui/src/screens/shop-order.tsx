import { decCmp, type DecStr, type IdleRow, intStr, type OrderRow, parseUserDecimal } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Checkbox,
  EmptyState,
  Input,
  QueryState,
  StatCard,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from "@sarbast/ui-kit";
import { Link, useNavigate } from "@tanstack/react-router";
import { Coins, FileText, PackageX } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { useUnitName } from "../shop";
import { Panel, Screen, TextField } from "../ui";

/** A suggested quantity without its empty decimals: "18.000" reads as eighteen thousand. */
const plain = (qty: string) => (qty.includes(".") ? qty.replace(/\.?0+$/, "") : qty);

/** The days a supplier takes and how long an order should last. */
function Days({ delivery, cover }: { delivery: number; cover: number }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.price.settings_save");
  const [f, setF] = useState({ delivery: String(delivery), cover: String(cover) });
  const whole = (s: string) => Number(parseUserDecimal(s) ?? Number.NaN);
  return (
    <form
      className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        const d = whole(f.delivery);
        const c = whole(f.cover);
        if (!Number.isInteger(d) || !Number.isInteger(c)) return;
        save.mutate(
          { delivery_days: d, cover_days: c },
          { onError: (err) => toast.add({ title: errorText(err), type: "error" }) },
        );
      }}
    >
      <TextField
        label={t("core.order.delivery_days")}
        value={f.delivery}
        onChange={(v) => setF({ ...f, delivery: v })}
        inputMode="numeric"
      />
      <TextField
        label={t("core.order.cover_days")}
        value={f.cover}
        onChange={(v) => setF({ ...f, cover: v })}
        inputMode="numeric"
      />
      <Button type="submit" variant="outline" disabled={save.isPending}>
        {t("core.common.save")}
      </Button>
    </form>
  );
}

/** What one supplier should be asked for, and the purchase draft it becomes. */
function Supplier({ rows, delivery, cover }: { rows: OrderRow[]; delivery: number; cover: number }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const save = useCoreMutation("core.invoice.save");
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const supplier = rows[0]?.supplier_id ?? "";
  const qtyOf = (r: OrderRow) => parseUserDecimal(typed[r.item_id] ?? plain(r.suggested)) as DecStr | null;
  const chosen = rows.filter((r) => !left.has(r.item_id));
  const ready = supplier && chosen.length > 0 && chosen.every((r) => decCmp(qtyOf(r) ?? "0", "0") > 0);

  const draft = () =>
    save.mutate(
      {
        kind: "purchase",
        party_id: supplier,
        date: workingDate(),
        due_date: workingDate(),
        notes: t("core.order.draft_note"),
        post: false,
        lines: chosen.map((r) => ({
          item_id: r.item_id,
          qty: qtyOf(r) as DecStr,
          unit_price_minor: r.last_price?.minor ?? intStr("0"),
          discount_minor: intStr("0"),
        })),
      },
      {
        onSuccess: (made) => navigate({ to: "/purchases/$id", params: { id: made.id } }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  return (
    <Panel
      title={rows[0]?.supplier_name || t("core.order.no_supplier")}
      testId="order-supplier"
      actions={
        supplier ? (
          <Button disabled={!ready || save.isPending} onClick={draft} data-testid="order-draft">
            <FileText aria-hidden />
            {t("core.order.draft")}
          </Button>
        ) : (
          <span className="text-caption text-muted-foreground">{t("core.order.no_supplier_hint")}</span>
        )
      }
    >
      <ul className="divide-y">
        {rows.map((r) => {
          const values = {
            sold: fmt.number(r.sold),
            daily: fmt.number(r.daily),
            minimum: fmt.number(r.minimum),
            delivery: fmt.number(delivery),
            cover: fmt.number(cover),
            unit: unitName(r),
          };
          return (
            <li key={r.item_id} className="flex flex-wrap items-center gap-2 py-2">
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is the control */}
              <label className="grid size-11 cursor-pointer place-items-center">
                <Checkbox
                  checked={!left.has(r.item_id)}
                  aria-label={t("core.item.pick_one", { name: r.name })}
                  onCheckedChange={(v) => {
                    const next = new Set(left);
                    if (v === true) next.delete(r.item_id);
                    else next.add(r.item_id);
                    setLeft(next);
                  }}
                />
              </label>
              <span className="flex min-w-48 flex-1 flex-col">
                <Link to="/items/$id" params={{ id: r.item_id }} className="font-medium hover:underline">
                  {r.name}
                </Link>
                <span className="text-caption text-muted-foreground">
                  {t("core.order.have", { qty: fmt.number(r.on_hand), unit: unitName(r) })}
                  {" · "}
                  {t(r.by_sales ? "core.order.why_sales" : "core.order.why_minimum", values)}
                </span>
              </span>
              {r.last_price ? (
                <span className="text-small text-muted-foreground">
                  {t("core.order.last_buy")} <Amount value={money.amount(r.last_price)} />
                </span>
              ) : null}
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                {t("core.order.qty")}
                <Input
                  className="h-11 w-24 text-center text-foreground"
                  inputMode="decimal"
                  aria-label={t("core.order.qty_of", { name: r.name })}
                  value={typed[r.item_id] ?? plain(r.suggested)}
                  onChange={(e) => setTyped({ ...typed, [r.item_id]: e.target.value })}
                />
              </label>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function ToOrder() {
  const t = useT();
  const errorText = useErrorText();
  const found = useCoreQuery("core.reorder.suggest", {});
  const groups = new Map<string, OrderRow[]>();
  for (const r of found.data?.rows ?? []) {
    const g = groups.get(r.supplier_id);
    if (g) g.push(r);
    else groups.set(r.supplier_id, [r]);
  }
  return (
    <QueryState
      pending={found.isPending}
      error={found.error ? errorText(found.error) : null}
      onRetry={() => found.refetch()}
      rows={5}
    >
      {found.data ? (
        <div className="flex flex-col gap-4">
          {groups.size === 0 ? (
            <EmptyState title={t("core.order.nothing")}>{t("core.order.nothing_hint")}</EmptyState>
          ) : (
            [...groups].map(([id, rows]) => (
              <Supplier key={id} rows={rows} delivery={found.data.delivery_days} cover={found.data.cover_days} />
            ))
          )}
          <Panel title={t("core.order.days")}>
            <Days
              key={`${found.data.delivery_days}-${found.data.cover_days}`}
              delivery={found.data.delivery_days}
              cover={found.data.cover_days}
            />
          </Panel>
        </div>
      ) : null}
    </QueryState>
  );
}

function Idle() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const found = useCoreQuery("core.reorder.idle", { days: 90 });
  const d = found.data;
  const line = (r: IdleRow) => (
    <li key={r.item_id}>
      <Link
        to="/items/$id"
        params={{ id: r.item_id }}
        className="flex min-h-14 flex-wrap items-center justify-between gap-2 py-1 hover:bg-muted"
      >
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">{r.name}</span>
          <span className="text-caption text-muted-foreground">
            {r.last_sale ? t("core.order.last_sold", { date: fmt.date(r.last_sale) }) : t("core.order.never_sold")}
          </span>
        </span>
        <span className="text-end">
          {fmt.number(r.on_hand)}
          {r.value ? (
            <>
              {" · "}
              <Amount value={money.amount(r.value)} />
            </>
          ) : null}
        </span>
      </Link>
    </li>
  );
  return (
    <QueryState
      pending={found.isPending}
      error={found.error ? errorText(found.error) : null}
      onRetry={() => found.refetch()}
      rows={5}
    >
      {d ? (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-2">
            <StatCard
              label={t("core.order.idle_count")}
              icon={PackageX}
              value={<Amount value={fmt.number(d.count)} />}
            />
            {d.total ? (
              <StatCard
                label={t("core.order.idle_money")}
                icon={Coins}
                value={<Amount value={money.amount(d.total)} />}
              />
            ) : null}
          </div>
          {d.rows.length ? (
            <Panel testId="order-idle">
              <ul className="divide-y">{d.rows.map(line)}</ul>
            </Panel>
          ) : (
            <EmptyState title={t("core.order.idle_none")} />
          )}
        </div>
      ) : null}
    </QueryState>
  );
}

/** What to order, and what is not selling. */
export function ShopOrderScreen() {
  const t = useT();
  const [tab, setTab] = useState("order");
  return (
    <Screen
      title={t("core.order.title")}
      description={t("core.order.description")}
      actions={
        <Button variant="outline" render={<Link to="/reports/$id" params={{ id: "stock_movement" }} />}>
          {t("core.order.movement_report")}
        </Button>
      }
    >
      <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
        <TabsList>
          <TabsTrigger value="order">{t("core.order.tab_order")}</TabsTrigger>
          <TabsTrigger value="idle">{t("core.order.tab_idle")}</TabsTrigger>
        </TabsList>
        <TabsContent value="order">
          <ToOrder />
        </TabsContent>
        <TabsContent value="idle">
          <Idle />
        </TabsContent>
      </Tabs>
    </Screen>
  );
}
