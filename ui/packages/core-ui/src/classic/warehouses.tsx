import type { ShopItem, Warehouse } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors } from "../lib";
import { warehouseName } from "../shop";
import { Facts, Panel, Screen, TextField } from "../ui";
import {
  ActiveChip,
  AutoField,
  CheckField,
  type Column,
  CompanyLine,
  DeleteAction,
  FormPage,
  LinkButton,
  ListTable,
  Missing,
  PAGE_SIZE,
  RowAction,
} from "./kit";

const useList = () => useCoreQuery("core.warehouse.list", {});

export function ClassicWarehouses() {
  const t = useT();
  const errorText = useErrorText();
  const list = useList();
  const remove = useCoreMutation("core.warehouse.delete");
  const [page, setPage] = useState(1);
  const rows = [...(list.data ?? [])].reverse();
  const columns: Column<Warehouse>[] = [
    { key: "code", label: t("core.classic.code"), cell: (w) => w.code },
    { key: "name", label: t("core.classic.name"), cell: (w) => warehouseName(w, t) },
    {
      key: "default",
      label: t("core.classic.default"),
      cell: (w) => (w.is_default ? <StatusChip tone="info">{t("core.classic.default")}</StatusChip> : "—"),
    },
    { key: "status", label: t("core.classic.status"), cell: (w) => <ActiveChip active={w.active} /> },
  ];
  const add = (
    <LinkButton to="/warehouses/new" primary testId="warehouse-new">
      {t("core.classic.warehouse.new")}
    </LinkButton>
  );
  return (
    <Screen
      title={t("core.nav.warehouses")}
      description={<CompanyLine />}
      actions={
        <LinkButton to="/warehouses/new" primary testId="warehouse-add">
          {`+ ${t("core.classic.warehouse.add")}`}
        </LinkButton>
      }
      testId="classic-warehouses"
    >
      <QueryState pending={list.isPending} error={list.error ? errorText(list.error) : null}>
        <ListTable
          rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
          columns={columns}
          rowKey={(w) => w.id}
          page={page}
          total={rows.length}
          onPage={setPage}
          empty={{
            title: t("core.classic.warehouse.empty"),
            hint: t("core.classic.warehouse.empty_hint"),
            action: add,
          }}
          actions={(w) => (
            <>
              <RowAction to={`/warehouses/${w.id}`} name={w.name}>
                {t("core.classic.view")}
              </RowAction>
              <RowAction to={`/warehouses/${w.id}/edit`} name={w.name}>
                {t("core.classic.edit")}
              </RowAction>
              <DeleteAction
                name={w.name}
                run={() => remove.mutateAsync({ id: w.id })}
                done={t("core.classic.warehouse.deleted")}
              />
            </>
          )}
        />
      </QueryState>
    </Screen>
  );
}

export function ClassicWarehouseNew() {
  const list = useList();
  return list.data ? <WarehouseForm first={list.data.length === 0} /> : null;
}

export function ClassicWarehouseEdit() {
  const { id } = useParams({ strict: false }) as { id?: string };
  const list = useList();
  const found = list.data?.find((w) => w.id === id);
  return found ? (
    <WarehouseForm key={found.id} warehouse={found} />
  ) : (
    <Missing query={list} back="/warehouses" />
  );
}

function WarehouseForm({ warehouse, first }: { warehouse?: Warehouse; first?: boolean }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const save = useCoreMutation("core.warehouse.save");
  const server = useFieldErrors(save.error);
  const [name, setName] = useState(warehouse ? warehouseName(warehouse, t) : "");
  const [address, setAddress] = useState(warehouse?.address ?? "");
  const [isDefault, setDefault] = useState(warehouse?.is_default ?? Boolean(first));
  const [active, setActive] = useState(warehouse?.active ?? true);
  const [tried, setTried] = useState(false);
  const submit = () => {
    setTried(true);
    if (!name.trim() || save.isPending) return;
    save.mutate(
      {
        id: warehouse?.id,
        name: name.trim(),
        address: address.trim(),
        // the server only moves the default to another warehouse, it never leaves the shop without one
        ...(isDefault ? { is_default: true } : {}),
        ...(warehouse ? { active } : {}),
      },
      {
        onSuccess: () => {
          toast.add({
            title: t(warehouse ? "core.classic.warehouse.saved" : "core.classic.warehouse.created"),
            type: "success",
          });
          void navigate({ to: "/warehouses" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  return (
    <FormPage
      title={t(warehouse ? "core.classic.warehouse.edit" : "core.classic.warehouse.new")}
      submitLabel={t(warehouse ? "core.classic.save_changes" : "core.classic.warehouse.create")}
      cancelTo="/warehouses"
      pending={save.isPending}
      onSubmit={submit}
      testId="warehouse-form"
    >
      <AutoField label={t("core.classic.warehouse.code")} value={warehouse?.code} hint={t("core.classic.auto_hint")} />
      <TextField
        label={t("core.classic.name")}
        value={name}
        onChange={setName}
        required
        autoFocus
        noExample
        error={(tried && !name.trim() ? t("core.validation.required") : null) ?? server.name}
      />
      <TextField label={t("core.classic.address")} value={address} onChange={setAddress} noExample />
      <CheckField label={t("core.classic.warehouse.is_default")} checked={isDefault} onChange={setDefault} />
      {warehouse ? <CheckField label={t("core.classic.active")} checked={active} onChange={setActive} /> : null}
    </FormPage>
  );
}

export function ClassicWarehouse() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const list = useList();
  const warehouse = list.data?.find((w) => w.id === id);
  const [page, setPage] = useState(1);
  const goods = useCoreQuery("core.warehouse.goods", { id, page, page_size: PAGE_SIZE });
  const columns: Column<ShopItem>[] = [
    { key: "name", label: t("core.classic.product"), cell: (i) => i.name },
    { key: "code", label: t("core.classic.code"), cell: (i) => i.code },
    { key: "stock", label: t("core.classic.stock"), cell: (i) => fmt.number(i.on_hand), end: true },
  ];
  if (!warehouse) return <Missing query={list} back="/warehouses" />;
  return (
    <Screen
      title={warehouseName(warehouse, t)}
      description={t("core.classic.code_line", { code: warehouse.code })}
      actions={
        <>
          <LinkButton to={`/warehouses/${id}/edit`}>{t("core.classic.edit")}</LinkButton>
          <LinkButton to="/warehouses">{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-warehouse"
    >
      <Panel title={t("core.classic.warehouse.info")}>
        <Facts
          items={[
            { label: t("core.classic.code"), value: warehouse.code },
            {
              label: t("core.classic.default"),
              value: t(warehouse.is_default ? "core.classic.yes" : "core.classic.no"),
            },
            { label: t("core.classic.status"), value: <ActiveChip active={warehouse.active} /> },
            { label: t("core.classic.address"), value: warehouse.address || "—" },
          ]}
        />
      </Panel>
      <Panel title={t("core.classic.warehouse.stock")}>
        <QueryState pending={goods.isPending} error={goods.error ? errorText(goods.error) : null}>
          <ListTable
            rows={goods.data?.rows ?? []}
            columns={columns}
            rowKey={(i) => i.id}
            page={page}
            total={goods.data?.total ?? 0}
            onPage={setPage}
            empty={{ title: t("core.classic.warehouse.no_stock") }}
          />
        </QueryState>
      </Panel>
    </Screen>
  );
}
