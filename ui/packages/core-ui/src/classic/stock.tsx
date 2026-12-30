import type { Item, StockLevel } from "@sarbast/client-core";
import { decCmp } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useCoreQuery, useErrorText } from "../lib";
import { useWarehouses } from "../screens/warehouses";
import { useUnitName } from "../shop";
import { Panel, Screen, SelectField } from "../ui";
import { type Column, CompanyLine, LinkButton, ListTable } from "./kit";

const STOCK_PAGE = 20;
const NONE = { warehouse: "", item: "" };

const byName = <T extends { name: string }>(rows: readonly T[]) =>
  [...rows].sort((a, b) => a.name.localeCompare(b.name));

/** What is in stock, one row for each product and warehouse. */
export function ClassicStock() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const items = useCoreQuery("core.item.list", {});
  const levels = useCoreQuery("core.stock.levels", {});
  const warehouses = useWarehouses();
  const [picked, setPicked] = useState(NONE);
  const [shown, setShown] = useState(NONE);
  const [page, setPage] = useState(1);
  const goods = items.data ?? [];
  const item = new Map(goods.map((i) => [i.id, i]));
  const place = new Map(warehouses.all.map((w, at) => [w.id, { ...w, at }]));
  const order = new Map(goods.map((i, at) => [i.id, at]));
  const rows = (levels.data ?? [])
    .filter(
      (l) =>
        item.has(l.item_id) &&
        decCmp(l.on_hand, "0") > 0 &&
        (!shown.warehouse || l.warehouse_id === shown.warehouse) &&
        (!shown.item || l.item_id === shown.item),
    )
    .sort(
      (a, b) =>
        (place.get(a.warehouse_id)?.at ?? 0) - (place.get(b.warehouse_id)?.at ?? 0) ||
        (order.get(a.item_id) ?? 0) - (order.get(b.item_id) ?? 0),
    );
  const low = goods.filter((i) => i.tracked !== false && decCmp(i.on_hand, i.reorder_level) <= 0);
  const columns: Column<StockLevel>[] = [
    { key: "item", label: t("core.classic.product"), cell: (l) => item.get(l.item_id)?.name },
    { key: "code", label: t("core.classic.code"), cell: (l) => item.get(l.item_id)?.code },
    { key: "warehouse", label: t("core.classic.goods.warehouse"), cell: (l) => place.get(l.warehouse_id)?.name },
    {
      key: "stock",
      label: t("core.classic.stock"),
      cell: (l) => `${fmt.number(l.on_hand)} ${unitName(item.get(l.item_id) as Item)}`,
      end: true,
    },
  ];
  const filter = (e: FormEvent) => {
    e.preventDefault();
    setShown(picked);
    setPage(1);
  };
  const clear = () => {
    setPicked(NONE);
    setShown(NONE);
    setPage(1);
  };
  return (
    <Screen
      title={t("core.classic.goods.stock_title")}
      description={<CompanyLine />}
      actions={
        <LinkButton to="/movements/new" primary>
          {t("core.classic.goods.record_move")}
        </LinkButton>
      }
      testId="classic-stock"
    >
      <QueryState pending={items.isPending || levels.isPending} error={items.error ? errorText(items.error) : null}>
        {low.length ? (
          <Panel title={t("core.classic.goods.low")} testId="low-stock">
            <ul className="flex flex-col gap-1 text-small">
              {low.map((i) => (
                <li key={i.id}>
                  {t("core.classic.goods.low_row", {
                    name: i.name,
                    code: i.code,
                    total: fmt.number(i.on_hand),
                    level: fmt.number(i.reorder_level),
                  })}
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}
        <form onSubmit={filter} className="grid items-end gap-3 rounded-xl border bg-card p-4 md:grid-cols-3">
          <SelectField
            label={t("core.classic.goods.warehouse")}
            value={picked.warehouse || "all"}
            onChange={(v) => setPicked((x) => ({ ...x, warehouse: v === "all" ? "" : v }))}
            options={[
              { value: "all", label: t("core.classic.goods.all_warehouses") },
              ...byName(warehouses.active).map((w) => ({ value: w.id, label: w.name })),
            ]}
          />
          <SelectField
            label={t("core.classic.product")}
            value={picked.item || "all"}
            onChange={(v) => setPicked((x) => ({ ...x, item: v === "all" ? "" : v }))}
            searchable
            options={[
              { value: "all", label: t("core.classic.goods.all_products") },
              ...byName(goods.filter((i) => i.active)).map((i) => ({ value: i.id, label: i.name })),
            ]}
          />
          <div className="flex gap-2">
            <Button type="submit">{t("core.classic.goods.filter")}</Button>
            <Button type="button" variant="outline" onClick={clear}>
              {t("core.classic.goods.clear")}
            </Button>
          </div>
        </form>
        <ListTable
          testId="classic-stock-table"
          rows={rows.slice((page - 1) * STOCK_PAGE, page * STOCK_PAGE)}
          columns={columns}
          rowKey={(l) => `${l.warehouse_id}:${l.item_id}`}
          page={page}
          pageSize={STOCK_PAGE}
          total={rows.length}
          onPage={setPage}
          empty={{ title: t("core.classic.goods.stock_empty"), hint: t("core.classic.goods.stock_empty_hint") }}
        />
      </QueryState>
    </Screen>
  );
}

/** Pick a warehouse, then see every product in it, the empty ones too. */
export function ClassicStockByWarehouse() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const name = useCoreQuery("core.system.hello", {}).data?.company_name ?? "";
  const items = useCoreQuery("core.item.list", {});
  const { active, onHand } = useWarehouses();
  const [picked, setPicked] = useState("");
  const [shown, setShown] = useState("");
  const [tried, setTried] = useState(false);
  const warehouse = active.find((w) => w.id === shown);
  const columns: Column<Item>[] = [
    {
      key: "item",
      label: t("core.classic.goods.item"),
      cell: (i) => (
        <Link to="/items/$id" params={{ id: i.id }} className="text-primary underline underline-offset-4">
          {i.name}
        </Link>
      ),
    },
    { key: "code", label: t("core.classic.code"), cell: (i) => i.code },
    {
      key: "stock",
      label: t("core.classic.stock"),
      cell: (i) => fmt.number(onHand(shown, i.id)),
      end: true,
    },
    { key: "unit", label: t("core.classic.goods.unit"), cell: (i) => unitName(i) },
  ];
  const show = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setShown(picked);
  };
  return (
    <Screen
      title={t("core.classic.goods.store_title")}
      description={t("core.classic.goods.store_hint", { name })}
      testId="classic-stock-warehouse"
    >
      <form onSubmit={show} noValidate className="grid items-end gap-3 rounded-xl border bg-card p-4 md:grid-cols-3">
        <SelectField
          className="md:col-span-2"
          label={t("core.classic.goods.warehouse")}
          value={picked}
          onChange={setPicked}
          required
          placeholder={t("core.classic.goods.choose")}
          error={tried && !picked ? t("core.validation.required") : null}
          options={byName(active).map((w) => ({ value: w.id, label: w.name }))}
        />
        <Button type="submit">{t("core.classic.goods.show_items")}</Button>
      </form>
      {warehouse ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-h3">{t("core.classic.goods.items_of", { name: warehouse.name })}</h2>
            <Link
              to="/warehouses/$id"
              params={{ id: warehouse.id }}
              className="text-primary underline underline-offset-4"
            >
              {t("core.classic.goods.warehouse_details")}
            </Link>
          </div>
          <QueryState pending={items.isPending} error={items.error ? errorText(items.error) : null}>
            <ListTable
              rows={byName((items.data ?? []).filter((i) => i.active))}
              columns={columns}
              rowKey={(i) => i.id}
              empty={{ title: t("core.classic.goods.no_items") }}
            />
          </QueryState>
        </>
      ) : (
        <Panel title={t("core.classic.goods.no_warehouse")}>
          <p className="text-muted-foreground">{t("core.classic.goods.no_warehouse_hint")}</p>
        </Panel>
      )}
    </Screen>
  );
}
