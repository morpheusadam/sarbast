import {
  intStr,
  type InvoicePageQuery,
  type InvoiceSummary,
  type Money,
  type ShopPaymentDoc,
} from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip } from "@sarbast/ui-kit";
import { Link, useParams } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useCoreQuery, useErrorText, workingDate } from "../lib";
import { PortalLinkButton } from "../screens/portal-link";
import { Facts, Panel, Screen, SelectField, TextField } from "../ui";
import { ActiveChip, type Column, CompanyLine, LinkButton, ListTable, Missing, PAGE_SIZE, RowAction } from "./kit";
import { ApprovalChip, Balance, useCells } from "./people";

/** The contact of the address bar; inactive ones too. */
export function useParty() {
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const query = useCoreQuery("core.party.list", { all: true, staff: true });
  return { party: query.data?.find((p) => p.id === id), query };
}

const TYPES = ["sale", "purchase"] as const;
const STATES = ["draft", "unpaid", "partial", "paid", "overdue", "void"] as const;
const NO_FILTER = { kind: "", state: "", from: "", to: "" };
type Filter = typeof NO_FILTER;

function query(f: Filter): Partial<InvoicePageQuery> {
  return {
    ...(f.kind ? { kind: f.kind as InvoicePageQuery["kind"] } : {}),
    ...(f.state === "draft" || f.state === "void" ? { status: f.state } : {}),
    ...(f.state && f.state !== "draft" && f.state !== "void" ? { pay: f.state as InvoicePageQuery["pay"] } : {}),
    ...(f.from ? { from: f.from as InvoicePageQuery["from"] } : {}),
    ...(f.to ? { to: f.to as InvoicePageQuery["to"] } : {}),
  };
}

function InvoiceState({ invoice: i }: { invoice: InvoiceSummary }) {
  const t = useT();
  const state =
    i.status !== "posted"
      ? i.status
      : i.pay_status !== "paid" && i.due_date && i.due_date < workingDate()
        ? "overdue"
        : i.pay_status;
  const tone = { void: "draft", draft: "draft", paid: "profit", partial: "warning", unpaid: "info", overdue: "loss" };
  return <StatusChip tone={tone[state] as "draft"}>{t(`core.classic.people.invoice.${state}`)}</StatusChip>;
}

/** The invoices of one contact with the old program's filter. */
function Invoices({ partyId }: { partyId: string }) {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const [draft, setDraft] = useState(NO_FILTER);
  const [filter, setFilter] = useState(NO_FILTER);
  const [page, setPage] = useState(1);
  const found = useCoreQuery("core.invoice.page", {
    party_id: partyId,
    ...query(filter),
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  const set = (patch: Partial<Filter>) => setDraft((f) => ({ ...f, ...patch }));
  const apply = (next: Filter) => {
    setFilter(next);
    setPage(1);
  };
  const all = { value: "", label: t("core.classic.all") };
  const columns: Column<InvoiceSummary>[] = [
    { key: "number", label: t("core.classic.number"), cell: (i) => <bdi dir="ltr">{i.number}</bdi> },
    {
      key: "kind",
      label: t("core.classic.kind"),
      cell: (i) => t(`core.classic.people.${i.kind}`),
    },
    { key: "date", label: t("core.classic.date"), cell: (i) => fmt.date(i.date) },
    { key: "total", label: t("core.classic.amount"), cell: (i) => fmt.money(i.doc_total ?? i.total), end: true },
    { key: "status", label: t("core.classic.status"), cell: (i) => <InvoiceState invoice={i} /> },
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <SelectField
          label={t("core.classic.kind")}
          value={draft.kind}
          onChange={(kind) => set({ kind })}
          options={[all, ...TYPES.map((k) => ({ value: k, label: t(`core.classic.people.${k}`) }))]}
          className="w-40"
        />
        <SelectField
          label={t("core.classic.status")}
          value={draft.state}
          onChange={(state) => set({ state })}
          options={[all, ...STATES.map((s) => ({ value: s, label: t(`core.classic.people.invoice.${s}`) }))]}
          className="w-56"
        />
        <TextField
          type="date"
          noExample
          label={t("core.classic.from")}
          value={draft.from}
          onChange={(from) => set({ from })}
          className="w-72"
        />
        <TextField
          type="date"
          noExample
          label={t("core.classic.to")}
          value={draft.to}
          onChange={(to) => set({ to })}
          className="w-72"
        />
        <Button onClick={() => apply(draft)}>{t("core.classic.people.apply_filter")}</Button>
        <Button
          variant="outline"
          onClick={() => {
            setDraft(NO_FILTER);
            apply(NO_FILTER);
          }}
        >
          {t("core.classic.clear")}
        </Button>
      </div>
      <QueryState pending={found.isPending} error={found.error ? errorText(found.error) : null}>
        <ListTable
          rows={found.data?.rows ?? []}
          columns={columns}
          rowKey={(i) => i.id}
          page={page}
          total={found.data?.count ?? 0}
          onPage={setPage}
          testId="person-invoices"
          empty={{ title: t("core.classic.people.no_invoices") }}
          actions={(i) => (
            <RowAction to={`/${i.kind.startsWith("sale") ? "sales" : "purchases"}/${i.id}`} name={i.number}>
              {t("core.classic.view")}
            </RowAction>
          )}
        />
      </QueryState>
    </div>
  );
}

function Payments({ rows }: { rows: readonly ShopPaymentDoc[] }) {
  const t = useT();
  const fmt = useFormat();
  const [page, setPage] = useState(1);
  const columns: Column<ShopPaymentDoc>[] = [
    {
      key: "number",
      label: t("core.classic.number"),
      cell: (p) => (
        <Link to={`/money/${p.id}` as "/"} className="underline">
          <bdi dir="ltr">{p.number}</bdi>
        </Link>
      ),
    },
    { key: "kind", label: t("core.classic.kind"), cell: (p) => t(`core.doc_type.${p.kind}`) },
    { key: "date", label: t("core.classic.date"), cell: (p) => fmt.date(p.date) },
    {
      key: "invoice",
      label: t("core.classic.invoice"),
      cell: (p) =>
        p.invoice_id && p.invoice_number ? (
          <Link
            to={`/${p.invoice_kind?.startsWith("purchase") ? "purchases" : "sales"}/${p.invoice_id}` as "/"}
            className="underline"
          >
            <bdi dir="ltr">{p.invoice_number}</bdi>
          </Link>
        ) : (
          "-"
        ),
    },
    { key: "amount", label: t("core.classic.amount"), cell: (p) => fmt.money(p.amount), end: true },
  ];
  return (
    <ListTable
      rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
      columns={columns}
      rowKey={(p) => p.id}
      page={page}
      total={rows.length}
      onPage={setPage}
      testId="person-payments"
      empty={{ title: t("core.classic.people.no_payments") }}
      actions={(p) => (
        <RowAction to={`/money/${p.id}`} name={p.number}>
          {t("core.classic.view")}
        </RowAction>
      )}
    />
  );
}

function Card({ to, label, value, more }: { to: string; label: string; value: ReactNode; more: string }) {
  return (
    <a href={to} className="rounded-xl border bg-card p-4 hover:bg-muted">
      <div className="text-small text-muted-foreground">{label}</div>
      <div className="mt-1 text-h2 font-bold tabular-nums">{value}</div>
      <div className="mt-1 text-caption text-muted-foreground">{more}</div>
    </a>
  );
}

export function ClassicPerson() {
  const t = useT();
  const fmt = useFormat();
  const { party, query } = useParty();
  const cellsOf = useCells();
  const id = party?.id ?? "";
  const counted = useCoreQuery("core.invoice.page", { party_id: id, limit: 1 }, Boolean(party));
  const money = useCoreQuery("core.money.page", { party_id: id, limit: 500 }, Boolean(party));
  if (!party) return <Missing query={query} back="/contacts" />;
  const paid = (money.data?.rows ?? []).filter((p) => p.status !== "void");
  const zero: Money = { ...party.balance, minor: intStr(0n) };
  const facts: [string, ReactNode][] = [
    [t("core.classic.people.code"), <bdi dir="ltr">{party.code || "-"}</bdi>],
    [t("core.classic.name"), party.name],
    [t("core.classic.email"), party.profile?.email],
    [t("core.classic.phone"), party.phone ? <bdi dir="ltr">{party.phone}</bdi> : ""],
    [t("core.classic.people.tax_id"), party.tax_id],
    [t("core.classic.people.credit_limit_plain"), fmt.money(party.credit_limit ?? zero)],
    [t("core.classic.people.approval_state"), <ApprovalChip status="approved" />],
    [t("core.classic.status"), <ActiveChip active={party.active} />],
    [t("core.classic.address"), party.address],
  ];
  return (
    <Screen
      title={party.name}
      description={<CompanyLine />}
      actions={
        <>
          <LinkButton to={`/contacts/${id}/statement`}>{t("core.classic.people.statement")}</LinkButton>
          <LinkButton to={`/contacts/${id}/edit`} primary>
            {t("core.classic.edit")}
          </LinkButton>
          <LinkButton to="/contacts">{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-person"
    >
      <div className="grid gap-4 md:grid-cols-3">
        <Link to={`/contacts/${id}/statement` as "/"} className="rounded-xl border bg-card p-4 hover:bg-muted">
          <div className="text-small text-muted-foreground">{t("core.classic.people.balance")}</div>
          <div className="mt-1 text-h2 font-bold tabular-nums">
            <Balance cells={cellsOf(party)} />
          </div>
          <div className="mt-1 text-caption text-muted-foreground">{t("core.classic.people.see_statement")}</div>
        </Link>
        <Card
          to="#customer-invoices"
          label={t("core.classic.people.invoice_count")}
          value={fmt.number(String(counted.data?.count ?? 0))}
          more={t("core.classic.people.see_invoices")}
        />
        <Card
          to="#customer-payments"
          label={t("core.classic.people.total_receipts")}
          value={fmt.money(money.data?.totals.received ?? zero)}
          more={t("core.classic.people.see_receipts")}
        />
      </div>
      <Panel title={t("core.classic.people.info")}>
        <Facts items={facts.filter(([, v]) => v).map(([label, value]) => ({ label, value }))} />
      </Panel>
      {party.active ? (
        <Panel title={t("core.classic.people.portal_title")}>
          <p className="mb-3 text-small text-muted-foreground">{t("core.classic.people.portal_hint")}</p>
          <div className="flex">
            <PortalLinkButton partyId={id} />
          </div>
        </Panel>
      ) : null}
      <div id="customer-invoices">
        <Panel
          title={t("core.classic.people.invoices")}
          actions={<LinkButton to={`/contacts/${id}/invoices`}>{t("core.classic.people.all_invoices")}</LinkButton>}
        >
          <Invoices partyId={id} />
        </Panel>
      </div>
      <div id="customer-payments">
        <Panel title={t("core.classic.people.payments")}>
          <Payments rows={paid} />
        </Panel>
      </div>
    </Screen>
  );
}

export function ClassicPersonInvoices() {
  const t = useT();
  const { party, query } = useParty();
  if (!party) return <Missing query={query} back="/contacts" />;
  return (
    <Screen
      title={t("core.classic.people.invoices_of", { name: party.name })}
      description={<CompanyLine />}
      actions={<LinkButton to={`/contacts/${party.id}`}>{t("core.classic.back")}</LinkButton>}
      testId="classic-person-invoices"
    >
      <Invoices partyId={party.id} />
    </Screen>
  );
}
