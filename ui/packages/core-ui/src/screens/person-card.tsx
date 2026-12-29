import type { IsoDate, Money, PartyDocumentsInput, PartyDocumentType } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, QueryState, StatusChip } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { docPath, docStatusTone, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Facts, SelectField, TextField } from "../ui";
import { Pager } from "./people-list";

const PAGE = 25;
const TYPES = ["sale", "purchase", "sale_return", "purchase_return", "receipt", "payment"] as const;
const STATES = ["unpaid", "partial", "paid", "overdue", "draft", "posted", "void"] as const;

/** A person at a glance: how many invoices, how much money each way, and how they pay. */
export function PersonCard({ partyId }: { partyId: string }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const card = useCoreQuery("core.party.card", { id: partyId }).data;
  if (!card) return null;
  const sums = (cells: readonly Money[]) =>
    cells.length === 0 ? (
      t("core.people.nothing")
    ) : (
      <span className="flex flex-col">
        {cells.map((m) => (
          <Amount key={m.unit} value={money.amount(m)} unit={fmt.currency(m.unit)} />
        ))}
      </span>
    );
  return (
    <div data-testid="person-card">
      <Facts
        items={[
          ...(["sale", "purchase", "sale_return", "purchase_return"] as const)
            .filter((k) => k === "sale" || card.invoices[k] > 0)
            .map((k) => ({ label: t(`core.people.count.${k}`), value: fmt.number(card.invoices[k]) })),
          { label: t("core.people.received"), value: sums(card.received) },
          { label: t("core.people.paid"), value: sums(card.paid) },
          {
            label: t("core.people.last_visit"),
            value: card.last_visit ? fmt.date(card.last_visit) : t("core.common.none"),
          },
          {
            label: t("core.people.avg_days"),
            value:
              card.avg_pay_days === null
                ? t("core.common.none")
                : t("core.people.days", { days: fmt.number(card.avg_pay_days) }),
          },
        ]}
      />
    </div>
  );
}

/** The person's papers, filtered and paged by the server. */
export function PersonDocuments({ partyId }: { partyId: string }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const [kind, setKind] = useState("*");
  const [status, setStatus] = useState("*");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const list = useCoreQuery("core.party.documents", {
    id: partyId,
    ...(kind !== "*" ? { kind: kind as PartyDocumentType } : {}),
    ...(status !== "*" ? { status: status as NonNullable<PartyDocumentsInput["status"]> } : {}),
    ...(from ? { from: from as IsoDate } : {}),
    ...(to ? { to: to as IsoDate } : {}),
    limit: PAGE,
    offset: page * PAGE,
  });
  const change = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPage(0);
  };
  const open = (type: PartyDocumentType, id: string) =>
    type === "sale" || type === "purchase" ? docPath({ type, id }) : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
        <SelectField
          label={t("core.money.kind")}
          value={kind}
          onChange={change(setKind)}
          options={[
            { value: "*", label: t("core.people.any_document") },
            ...TYPES.map((k) => ({ value: k, label: t(`core.people.doc.${k}`) })),
          ]}
          testId="documents-kind"
        />
        <SelectField
          label={t("core.invoice.status")}
          value={status}
          onChange={change(setStatus)}
          options={[
            { value: "*", label: t("core.people.any_state") },
            ...STATES.map((k) => ({
              value: k,
              label: t(
                k === "overdue"
                  ? "core.shop.view.overdue"
                  : k === "draft" || k === "posted" || k === "void"
                    ? `core.status.${k}`
                    : `core.pay_status.${k}`,
              ),
            })),
          ]}
          testId="documents-state"
        />
        <TextField type="date" noExample label={t("core.report.from")} value={from} onChange={change(setFrom)} />
        <TextField type="date" noExample label={t("core.report.to")} value={to} onChange={change(setTo)} />
      </div>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        {list.data?.rows.length ? (
          <ul className="divide-y rounded-xl border bg-card" data-testid="person-documents">
            {list.data.rows.map((r) => {
              const to = open(r.type, r.id);
              const number = <bdi dir="ltr">{r.number}</bdi>;
              return (
                <li key={r.id} className="flex min-h-14 flex-wrap items-center justify-between gap-2 p-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">
                      {t(`core.people.doc.${r.type}`)}{" "}
                      {to ? (
                        <Button variant="link" className="h-11 px-1" render={<Link to={to}>{number}</Link>} />
                      ) : (
                        number
                      )}
                    </span>
                    <span className="text-caption text-muted-foreground">{fmt.date(r.date)}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <Amount value={money.amount(r.amount)} unit={fmt.currency(r.amount.unit)} />
                    <StatusChip tone={r.status === "pending" ? "warning" : docStatusTone[r.status]}>
                      {t(r.status === "pending" ? "core.status.waiting" : `core.status.${r.status}`)}
                    </StatusChip>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
            {t("core.people.no_documents")}
          </p>
        )}
        <Pager page={page} total={list.data?.total ?? 0} size={PAGE} onPage={setPage} />
      </QueryState>
    </div>
  );
}
