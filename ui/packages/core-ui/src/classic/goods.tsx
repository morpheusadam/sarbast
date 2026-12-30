import type { ItemTrade, Money, ShopItem } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { QueryState } from "@sarbast/ui-kit";
import { Link, Navigate, useParams, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { useSeesCost } from "../screens/staff";
import { useUnitName, warehouseName } from "../shop";
import { Facts, Panel, Screen } from "../ui";
import {
  ActiveChip,
  type Column,
  CompanyLine,
  DeleteAction,
  LinkButton,
  ListTable,
  PAGE_SIZE,
  RowAction,
  Missing,
} from "./kit";

export function ClassicItems() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const [page, setPage] = useState(1);
  const address = useSearch({ strict: false }) as { new?: string };
  const list = useCoreQuery("core.item.query", {
    sort: "newest",
    visibility: "all",
    page,
    page_size: PAGE_SIZE,
    rows_only: true,
  });
  const remove = useCoreMutation("core.item.delete");
  // the "new product" shortcut opens the page of its own
  if (address.new) return <Navigate to="/items/new" replace />;
  const columns: Column<ShopItem>[] = [
    { key: "code", label: t("core.classic.code"), cell: (i) => i.code },
    { key: "name", label: t("core.classic.name"), cell: (i) => i.name },
    { key: "unit", label: t("core.classic.goods.unit"), cell: (i) => unitName(i) },
    { key: "price", label: t("core.classic.goods.price"), cell: (i) => money.full(i.price), end: true },
    { key: "stock", label: t("core.classic.goods.total_stock"), cell: (i) => fmt.number(i.on_hand), end: true },
    { key: "status", label: t("core.classic.status"), cell: (i) => <ActiveChip active={i.active} /> },
  ];
  return (
    <Screen
      title={t("core.classic.goods.title")}
      description={<CompanyLine />}
      actions={
        <LinkButton to="/items/new" primary testId="item-add">
          {`+ ${t("core.classic.goods.add")}`}
        </LinkButton>
      }
      testId="classic-items"
    >
      <QueryState pending={list.isPending} error={list.error ? errorText(list.error) : null}>
        <ListTable
          testId="classic-item-table"
          rows={list.data?.rows ?? []}
          columns={columns}
          rowKey={(i) => i.id}
          page={page}
          total={list.data?.total ?? 0}
          onPage={setPage}
          empty={{
            title: t("core.classic.goods.empty"),
            hint: t("core.classic.goods.empty_hint"),
            action: (
              <LinkButton to="/items/new" primary>
                {t("core.classic.goods.new")}
              </LinkButton>
            ),
          }}
          actions={(i) => (
            <>
              <RowAction to={`/items/${i.id}`} name={i.name}>
                {t("core.classic.view")}
              </RowAction>
              <RowAction to={`/items/${i.id}/edit`} name={i.name}>
                {t("core.classic.edit")}
              </RowAction>
              <DeleteAction
                name={i.name}
                run={() => remove.mutateAsync({ id: i.id })}
                done={t("core.classic.goods.deleted")}
              />
            </>
          )}
        />
      </QueryState>
    </Screen>
  );
}

/** Where an invoice of this product stands now. */
function InvoiceState({ id }: { id: string }) {
  const t = useT();
  const invoice = useCoreQuery("core.invoice.get", { id }).data;
  if (!invoice) return null;
  return invoice.status === "posted" ? t(`core.pay_status.${invoice.pay_status}`) : t(`core.status.${invoice.status}`);
}

export function ClassicItem() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const unitName = useUnitName();
  const seesCost = useSeesCost();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const found = useCoreQuery("core.item.get", { id });
  const item = found.data;
  if (!item) return <Missing query={found} back="/items" />;
  const amount = (m: Money) => money.full(m);
  const quantity = (n: string) => `${fmt.number(n)} ${unitName(item)}`;
  const places: Column<(typeof item.stock)[number]>[] = [
    {
      key: "warehouse",
      label: t("core.classic.goods.warehouse"),
      cell: (s) => warehouseName({ name: s.warehouse_name }, t),
    },
    { key: "stock", label: t("core.classic.stock"), cell: (s) => quantity(s.on_hand), end: true },
  ];
  const trades: Column<ItemTrade>[] = [
    {
      key: "invoice",
      label: t("core.classic.goods.invoice"),
      cell: (x) => (
        <Link
          to={x.kind.startsWith("sale") ? "/sales/$id" : "/purchases/$id"}
          params={{ id: x.invoice_id }}
          className="text-primary underline underline-offset-4"
        >
          <bdi dir="ltr">{x.number}</bdi>
        </Link>
      ),
    },
    { key: "qty", label: t("core.classic.goods.qty"), cell: (x) => fmt.number(x.qty), end: true },
    { key: "status", label: t("core.classic.status"), cell: (x) => <InvoiceState id={x.invoice_id} /> },
  ];
  return (
    <Screen
      title={item.name}
      description={t("core.classic.code_line", { code: item.code })}
      actions={
        <>
          <LinkButton to={`/items/${id}/edit`}>{t("core.classic.edit")}</LinkButton>
          <LinkButton to="/items">{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-item"
    >
      <Panel title={t("core.classic.goods.info")}>
        <Facts
          items={[
            { label: t("core.classic.goods.sku_short"), value: item.code },
            { label: t("core.classic.goods.unit"), value: unitName(item) },
            ...(seesCost ? [{ label: t("core.classic.goods.cost"), value: amount(item.buy?.price ?? item.cost) }] : []),
            { label: t("core.classic.goods.price"), value: amount(item.price) },
            { label: t("core.classic.goods.tax_rate_short"), value: `${fmt.number(item.tax_rate ?? "0")}%` },
            { label: t("core.classic.status"), value: <ActiveChip active={item.active} /> },
          ]}
        />
        {item.description ? (
          <Facts items={[{ label: t("core.classic.goods.description"), value: item.description }]} />
        ) : null}
      </Panel>
      {item.stock.length ? (
        <Panel title={t("core.classic.goods.by_warehouse")}>
          <ListTable
            rows={item.stock}
            columns={places}
            rowKey={(s) => s.warehouse_id}
            empty={{ title: t("core.classic.warehouse.no_stock") }}
          />
        </Panel>
      ) : null}
      {item.invoices.length ? (
        <Panel title={t("core.classic.goods.in_invoices")}>
          <ListTable
            rows={item.invoices.slice(0, 10)}
            columns={trades}
            rowKey={(x) => `${x.invoice_id}-${item.invoices.indexOf(x)}`}
            empty={{ title: t("core.classic.goods.in_invoices") }}
          />
        </Panel>
      ) : null}
      <Panel title={t("core.classic.goods.stats")}>
        <Facts
          items={[
            { label: t("core.classic.goods.total_stock"), value: quantity(item.on_hand) },
            ...(Number(item.reorder_level) > 0
              ? [{ label: t("core.classic.goods.reorder"), value: fmt.number(item.reorder_level) }]
              : []),
          ]}
        />
      </Panel>
    </Screen>
  );
}
