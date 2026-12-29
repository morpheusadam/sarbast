import { useYearRange } from "../years";
import { isoDate, type JournalRow } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, EmptyState, QueryState } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreQuery, useErrorText, useMoney } from "../lib";
import { useShop, warehouseName } from "../shop";
import { DateBox, SelectField } from "../ui";
import { KindChip, Pager } from "./shop-common";
import { WarehousePicker } from "./warehouses";

const PAGE = 30;
const KINDS = ["in", "out", "adjust", "transfer"] as const;

/** The document behind a movement, opened when there is one. */
function Doc({ row }: { row: JournalRow }) {
  if (!row.invoice_id) return <bdi dir="ltr">{row.doc_no}</bdi>;
  return (
    <Link
      to={row.invoice_kind.startsWith("sale") ? "/sales/$id" : "/purchases/$id"}
      params={{ id: row.invoice_id }}
      className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
    >
      <bdi dir="ltr">{row.doc_no}</bdi>
    </Link>
  );
}

/**
 * What came in and what went out, a page at a time, filtered by place, kind and date. With one item it
 * also shows the stock left after each movement.
 */
export function ShopJournal({ itemId, testId }: { itemId?: string; testId: string }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const shop = useShop();
  const [f, setF] = useState<{ warehouse: string; kind: string; from: string | null; to: string | null }>({
    warehouse: "",
    kind: "all",
    from: null,
    to: null,
  });
  // untouched boxes follow the fiscal year being looked at
  const year = useYearRange();
  const from = f.from ?? year?.from ?? "";
  const to = f.to ?? year?.to ?? "";
  const [page, setPage] = useState(1);
  const set = (patch: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...patch }));
    setPage(1);
  };
  const found = useCoreQuery("core.stock.journal", {
    item_id: itemId,
    warehouse_id: f.warehouse || undefined,
    kind: KINDS.find((k) => k === f.kind),
    from: from ? isoDate(from) : undefined,
    to: to ? isoDate(to) : undefined,
    page,
    page_size: PAGE,
  });
  const rows = found.data?.rows ?? [];
  const balance = rows.some((r) => r.balance !== null);
  const costs = rows.some((r) => r.unit_cost !== null);
  const head = "p-2 text-start font-medium text-muted-foreground";
  const cell = "p-2 align-middle";

  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      <div className="grid items-end gap-2 md:grid-cols-2 xl:grid-cols-4">
        <WarehousePicker value={f.warehouse} onChange={(warehouse) => set({ warehouse })} all />
        <SelectField
          label={t("core.money.kind")}
          value={f.kind}
          onChange={(kind) => set({ kind })}
          options={[
            { value: "all", label: t("core.stock.all_kinds") },
            ...KINDS.map((k) => ({ value: k as string, label: t(`core.stock.kind.${k}`) })),
          ]}
        />
        <label className="flex flex-col gap-1.5 text-small font-medium">
          {t("core.stock.from")}
          <DateBox value={from} onChange={(from) => set({ from })} />
        </label>
        <label className="flex flex-col gap-1.5 text-small font-medium">
          {t("core.stock.to")}
          <DateBox value={to} onChange={(to) => set({ to })} />
        </label>
      </div>
      <QueryState
        pending={found.isPending}
        error={found.error ? errorText(found.error) : null}
        onRetry={() => found.refetch()}
        rows={5}
      >
        {rows.length === 0 ? (
          <EmptyState title={t("core.stock.empty")} />
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-small">
              <caption className="sr-only">{t("core.stock.moves")}</caption>
              <thead className="hidden bg-muted md:table-header-group">
                <tr>
                  <th className={head}>{t("core.invoice.date")}</th>
                  {itemId ? null : <th className={head}>{t("core.invoice.item")}</th>}
                  <th className={head}>{t("core.invoice.number")}</th>
                  <th className={head}>{t("core.money.kind")}</th>
                  <th className={head}>{t("core.warehouse.one")}</th>
                  <th className={head}>{t("core.invoice.qty")}</th>
                  {costs && shop ? <th className={head}>{t("core.stock.unit_cost")}</th> : null}
                  {balance ? <th className={head}>{t("core.item.balance_after")}</th> : null}
                  <th className={head}>{t("core.stock.user")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="flex flex-wrap items-center gap-x-2 border-t p-1 md:table-row md:p-0">
                    <td className={cell}>{fmt.date(r.date)}</td>
                    {itemId ? null : (
                      <td className={`${cell} w-full font-medium md:w-auto`}>
                        <Link
                          to="/items/$id"
                          params={{ id: r.item_id }}
                          className="inline-flex min-h-11 items-center hover:underline"
                        >
                          {r.item_name}
                        </Link>
                      </td>
                    )}
                    <td className={cell}>
                      <Doc row={r} />
                    </td>
                    <td className={cell}>
                      <KindChip kind={r.kind} />
                      {r.note ? (
                        <bdi dir="auto" className="block text-caption text-muted-foreground">
                          {r.note}
                        </bdi>
                      ) : null}
                    </td>
                    <td className={cell}>{warehouseName({ name: r.warehouse_name }, t)}</td>
                    <td className={cell}>
                      <bdi
                        dir="ltr"
                        className={r.qty.startsWith("-") || r.kind === "out" ? "text-loss" : "text-profit"}
                      >
                        {r.kind === "out" && !r.qty.startsWith("-") ? "-" : ""}
                        {r.qty.startsWith("-") || r.kind === "out" ? "" : "+"}
                        {fmt.number(r.qty)}
                      </bdi>
                    </td>
                    {costs && shop ? (
                      <td className={cell}>{r.unit_cost ? <Amount value={money.amount(r.unit_cost)} /> : null}</td>
                    ) : null}
                    {balance ? (
                      <td className={cell}>
                        {r.balance === null ? null : <Amount value={fmt.number(r.balance)} className="font-medium" />}
                      </td>
                    ) : null}
                    <td className={`${cell} text-muted-foreground`}>{r.user}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} size={PAGE} total={found.data?.total ?? 0} onChange={setPage} />
      </QueryState>
    </div>
  );
}
