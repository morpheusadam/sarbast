import { useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, EmptyState, Input, QueryState, StatCard } from "@sarbast/ui-kit";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, Boxes, Coins } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useCoreQuery, useErrorText, useMoney } from "../lib";
import { useUnitName } from "../shop";
import { Panel, Screen } from "../ui";
import { Pager, Picture } from "./shop-common";
import { useWarehouses } from "./warehouses";

const PAGE = 50;

/** What one warehouse holds, and what it is worth. */
export function WarehouseGoodsScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const unitName = useUnitName();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const { all } = useWarehouses();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const typed = useDeferredValue(search);
  const found = useCoreQuery("core.warehouse.goods", { id, search: typed.trim() || undefined, page });
  const rows = found.data?.rows ?? [];
  const name = all.find((w) => w.id === id)?.name ?? t("core.warehouse.one");

  return (
    <Screen title={name} description={t("core.warehouse.goods_hint")}>
      <Button variant="ghost" size="sm" className="self-start" render={<Link to="/warehouses" />}>
        <ArrowLeft aria-hidden className="rtl:rotate-180" />
        {t("core.nav.warehouses")}
      </Button>
      <div className="grid gap-3 md:grid-cols-2">
        <StatCard
          label={t("core.warehouse.items")}
          icon={Boxes}
          value={<Amount value={fmt.number(found.data?.total ?? 0)} />}
        />
        {found.data?.value ? (
          <StatCard
            label={t("core.warehouse.value")}
            icon={Coins}
            value={<Amount value={money.amount(found.data.value)} />}
          />
        ) : null}
      </div>
      <Input
        type="search"
        className="h-11"
        aria-label={t("core.item.search")}
        placeholder={t("core.item.search")}
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
      />
      <QueryState
        pending={found.isPending}
        error={found.error ? errorText(found.error) : null}
        onRetry={() => found.refetch()}
        rows={6}
      >
        {rows.length === 0 ? (
          <EmptyState title={t(search ? "core.item.none_found" : "core.warehouse.empty")} />
        ) : (
          <Panel testId="warehouse-goods">
            <ul className="divide-y">
              {rows.map((r) => (
                <li key={r.id}>
                  <Link
                    to="/items/$id"
                    params={{ id: r.id }}
                    className="flex min-h-14 items-center gap-3 py-1 hover:bg-muted"
                  >
                    <Picture url={r.picture} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{r.name}</span>
                      <bdi dir="ltr" className="self-start text-caption text-muted-foreground">
                        {r.code}
                      </bdi>
                    </span>
                    <span>
                      <Amount value={fmt.number(r.on_hand)} />{" "}
                      <span className="text-caption text-muted-foreground">{unitName(r)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        <Pager page={page} size={PAGE} total={found.data?.total ?? 0} onChange={setPage} />
      </QueryState>
    </Screen>
  );
}
