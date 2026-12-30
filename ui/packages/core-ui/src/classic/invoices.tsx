import type { InvoicePageQuery } from "@sarbast/client-core";
import { useT, useFormat } from "@sarbast/i18n";
import { Button, QueryState } from "@sarbast/ui-kit";
import { type FormEvent, useState } from "react";
import { todayIso, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Screen, SelectField } from "../ui";
import { useYearRange } from "../years";
import { baseOf, balanceOf, isOpen, StateChip, stateOf, useNamedParties } from "./invoice-common";
import { CompanyLine, LinkButton, ListTable, PAGE_SIZE, RowAction } from "./kit";

const FILTERS = ["unpaid", "draft", "sent", "partial", "paid", "overdue", "cancelled"] as const;
type Filter = (typeof FILTERS)[number];

const ASK: Record<Filter, Pick<InvoicePageQuery, "status" | "pay">> = {
  unpaid: { pay: "open" },
  draft: { status: "draft" },
  sent: { pay: "unpaid" },
  partial: { pay: "partial" },
  paid: { pay: "paid" },
  overdue: { pay: "overdue" },
  cancelled: { status: "void" },
};

/** Sales and purchases in one list, the newest first. */
export function ClassicInvoices() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const year = useYearRange();
  const parties = useNamedParties();
  const [picked, setPicked] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const list = useCoreQuery(
    "core.invoice.page",
    {
      ...(year ?? {}),
      ...(filter ? ASK[filter as Filter] : {}),
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
    },
    true,
    true,
  );
  const today = todayIso();
  const names = new Map(parties.list.map((p) => [p.id, p.name]));
  const show = (next: string) => {
    setPicked(next);
    setFilter(next);
    setPage(1);
  };
  const apply = (e: FormEvent) => {
    e.preventDefault();
    show(picked);
  };

  return (
    <Screen
      title={t("core.classic.invoice.title")}
      description={<CompanyLine />}
      actions={
        <LinkButton to="/sales/new" primary testId="invoice-add">
          {t("core.classic.invoice.new")}
        </LinkButton>
      }
      testId="classic-invoices"
    >
      <form onSubmit={apply} className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4">
        <SelectField
          label={t("core.classic.status")}
          value={picked}
          onChange={setPicked}
          placeholder={t("core.classic.all")}
          options={FILTERS.map((f) => ({
            value: f,
            label: t(f === "unpaid" ? "core.classic.invoice.state.open_all" : `core.classic.invoice.state.${f}`),
          }))}
          className="w-full md:w-64"
          testId="invoice-filter"
        />
        <Button type="submit">{t("core.classic.filter")}</Button>
        <Button type="button" variant="outline" onClick={() => show("")}>
          {t("core.classic.clear")}
        </Button>
      </form>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        <ListTable
          rows={list.data?.rows ?? []}
          rowKey={(r) => r.id}
          testId="invoice-table"
          columns={[
            { key: "number", label: t("core.classic.invoice.number"), cell: (r) => <bdi>{r.number}</bdi> },
            { key: "customer", label: t("core.classic.customer"), cell: (r) => names.get(r.party_id) ?? "-" },
            { key: "date", label: t("core.classic.date"), cell: (r) => fmt.date(r.date) },
            { key: "amount", label: t("core.classic.amount"), cell: (r) => money.full(balanceOf(r).total), end: true },
            {
              key: "left",
              label: t("core.classic.invoice.remaining"),
              cell: (r) => (isOpen(stateOf(r, today)) ? money.full(balanceOf(r).left) : "-"),
              end: true,
            },
            { key: "status", label: t("core.classic.status"), cell: (r) => <StateChip state={stateOf(r, today)} /> },
          ]}
          actions={(r) => (
            <>
              <RowAction to={`${baseOf(r.kind)}/${r.id}`} name={r.number}>
                {t("core.classic.view")}
              </RowAction>
              {r.status === "void" || r.kind.endsWith("_return") ? null : (
                <RowAction to={`${baseOf(r.kind)}/${r.id}/edit`} name={r.number}>
                  {t("core.classic.edit")}
                </RowAction>
              )}
            </>
          )}
          empty={{
            title: t("core.classic.invoice.empty"),
            action: (
              <LinkButton to="/sales/new" primary>
                {t("core.classic.invoice.empty_new")}
              </LinkButton>
            ),
          }}
          page={page}
          total={list.data?.count ?? 0}
          onPage={setPage}
        />
      </QueryState>
    </Screen>
  );
}
