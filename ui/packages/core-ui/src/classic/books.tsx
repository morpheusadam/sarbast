import type { Account, DocumentRow, JournalDraft, MoneyAccount, Party } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { QueryState, StatusChip } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { baseEquivalent } from "../fx-math";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { Facts, Screen } from "../ui";
import { useYearRange } from "../years";
import { type Column, CompanyLine, DeleteAction, LinkButton, ListTable, Missing, PAGE_SIZE, RowAction } from "./kit";

type Status = "draft" | "posted" | "void";

/** One row of the list: a saved draft or a posted hand-made entry. */
interface Entry {
  id: string;
  number: string;
  date: string;
  memo: string;
  lines: number;
  status: Status;
}

const STATUS_TONE = { draft: "draft", posted: "profit", void: "loss" } as const;

function EntryStatus({ status }: { status: Status }) {
  const t = useT();
  return <StatusChip tone={STATUS_TONE[status]}>{t(`core.classic.books.status.${status}`)}</StatusChip>;
}

const fromDraft = (d: JournalDraft): Entry => ({
  id: d.id,
  number: "",
  date: d.date,
  memo: d.memo,
  lines: d.lines.length,
  status: "draft",
});

// a reversal is a mirror entry in the books; the old list shows only the voided entry itself
const isManual = (r: DocumentRow) => r.type === "journal" && (r.reversible === true || r.status !== "posted");

export function ClassicJournal() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const year = useYearRange();
  const drafts = useCoreQuery("core.journal.draft_list", {});
  const docs = useCoreQuery("core.document.list", {});
  const [page, setPage] = useState(1);
  const rows: Entry[] = [
    ...(drafts.data ?? []).map(fromDraft),
    ...(docs.data ?? []).filter(isManual).map((r) => ({
      id: r.id,
      number: r.number,
      date: r.date,
      memo: r.memo ?? "",
      lines: r.lines,
      status: r.status,
    })),
  ]
    .filter((r) => !year || (r.date >= year.from && r.date <= year.to))
    .sort((a, b) => b.date.localeCompare(a.date));
  const columns: Column<Entry>[] = [
    { key: "number", label: t("core.classic.books.number"), cell: (r) => <bdi dir="ltr">{r.number || "—"}</bdi> },
    { key: "date", label: t("core.classic.date"), cell: (r) => fmt.date(r.date) },
    { key: "memo", label: t("core.classic.books.memo"), cell: (r) => r.memo || "-" },
    { key: "lines", label: t("core.classic.books.line_count"), cell: (r) => fmt.number(r.lines) },
    { key: "status", label: t("core.classic.status"), cell: (r) => <EntryStatus status={r.status} /> },
  ];
  const failed = drafts.error ?? docs.error;
  return (
    <Screen
      title={t("core.shopmenu.documents")}
      description={<CompanyLine />}
      actions={
        <LinkButton to="/journal/new" primary testId="journal-add">
          {`+ ${t("core.classic.books.add")}`}
        </LinkButton>
      }
      testId="classic-journal"
    >
      <QueryState pending={drafts.isPending || docs.isPending} error={failed ? errorText(failed) : null}>
        <ListTable
          rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
          columns={columns}
          rowKey={(r) => r.id}
          page={page}
          total={rows.length}
          onPage={setPage}
          empty={{
            title: t("core.classic.books.empty"),
            hint: t("core.classic.books.empty_hint"),
            action: (
              <LinkButton to="/journal/new" primary>
                {t("core.classic.books.add")}
              </LinkButton>
            ),
          }}
          actions={(r) => (
            <>
              <RowAction to={`/journal/${r.id}`} name={r.number || r.memo}>
                {t("core.classic.view")}
              </RowAction>
              {r.status === "draft" && drafts.data?.some((d) => d.id === r.id) ? (
                <RowAction to={`/journal/${r.id}/edit`} name={r.number || r.memo}>
                  {t("core.classic.edit")}
                </RowAction>
              ) : null}
            </>
          )}
        />
      </QueryState>
    </Screen>
  );
}

/** "1110 - Cash" from the "1110 Cash" the books send. */
const dashed = (account: string) => account.replace(" ", " - ");

interface ViewLine {
  who: string;
  memo: string;
  unit: string;
  debit: string;
  credit: string;
  /** Base value of the line, for an entry that mixes currencies. */
  baseDebit: bigint;
  baseCredit: bigint;
}

function EntryPage({
  number,
  date,
  memo,
  status,
  lines,
  actions,
}: {
  number: string;
  date: string;
  memo: string;
  status: Status;
  lines: ViewLine[];
  actions: React.ReactNode;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const oneUnit = new Set(lines.map((l) => l.unit)).size === 1 ? (lines[0]?.unit ?? baseUnit()) : null;
  const total = (side: "debit" | "credit") => {
    const sum = lines.reduce(
      (s, l) => s + (oneUnit ? BigInt(l[side]) : side === "debit" ? l.baseDebit : l.baseCredit),
      0n,
    );
    return money.full({ unit: oneUnit ?? baseUnit(), minor: String(sum) as Account["balance"]["minor"] });
  };
  const columns: Column<ViewLine & { key: number }>[] = [
    { key: "who", label: t("core.classic.books.who"), cell: (l) => l.who },
    { key: "memo", label: t("core.classic.books.line_text"), cell: (l) => l.memo || "-" },
    ...(["debit", "credit"] as const).map((side) => ({
      key: side,
      label: t(`core.classic.books.${side}`),
      cell: (l: ViewLine) =>
        l[side] === "0" ? "-" : money.full({ unit: l.unit, minor: l[side] as Account["balance"]["minor"] }),
      end: true,
    })),
  ];
  return (
    <Screen
      title={t("core.classic.books.entry")}
      description={t("core.classic.books.entry_number", { number: number || "—" })}
      actions={
        <>
          <EntryStatus status={status} />
          {actions}
          <LinkButton to="/journal">{t("core.classic.books.back_to_list")}</LinkButton>
        </>
      }
      testId="classic-entry"
    >
      <Facts
        items={[
          { label: t("core.classic.date"), value: fmt.date(date) },
          { label: t("core.classic.books.total_debit"), value: total("debit") },
          { label: t("core.classic.books.total_credit"), value: total("credit") },
          ...(memo ? [{ label: t("core.classic.books.memo_doc"), value: memo }] : []),
        ]}
      />
      <ListTable
        rows={lines.map((l, key) => ({ ...l, key }))}
        columns={columns}
        rowKey={(l) => String(l.key)}
        empty={{ title: t("core.classic.books.empty") }}
      />
    </Screen>
  );
}

/** Names the lines of a draft, which only hold ids. */
export function partyLabel(party: Party): string {
  return party.code ? `${party.code} - ${party.name}` : party.name;
}

export const accountLabel = (a: MoneyAccount | Account) => `${a.code} - ${a.name}`;

function DraftView({ draft }: { draft: JournalDraft }) {
  const t = useT();
  const navigate = useNavigate();
  const banks = useCoreQuery("core.money.accounts", { all: true }).data ?? [];
  const accounts = useCoreQuery("core.account.list", {}).data ?? [];
  const parties = useCoreQuery("core.party.list", { kind: "all" }).data ?? [];
  const post = useCoreMutation("core.journal.draft_post");
  const remove = useCoreMutation("core.journal.draft_delete");
  const lines: ViewLine[] = draft.lines.map((l) => {
    const party = parties.find((p) => p.id === l.party_id);
    const account = banks.find((b) => b.ledger_id === l.account_id) ?? accounts.find((a) => a.id === l.account_id);
    const debit = l.debit_minor ?? "0";
    const credit = l.credit_minor ?? "0";
    const base = BigInt(l.base_minor ?? (debit === "0" ? credit : debit));
    return {
      who: party ? `${partyLabel(party)} (${t("core.classic.customer")})` : account ? accountLabel(account) : "-",
      memo: l.memo ?? "",
      unit: l.unit ?? baseUnit(),
      debit,
      credit,
      baseDebit: debit === "0" ? 0n : base,
      baseCredit: credit === "0" ? 0n : base,
    };
  });
  const name = draft.memo || t("core.classic.books.entry");
  return (
    <EntryPage
      number=""
      date={draft.date}
      memo={draft.memo}
      status="draft"
      lines={lines}
      actions={
        <>
          <DeleteAction
            outlined
            plain
            name={name}
            label={t("core.classic.books.confirm")}
            question={t("core.classic.books.confirm_ask")}
            done={t("core.classic.books.confirmed")}
            run={async () => {
              const made = await post.mutateAsync({ id: draft.id });
              await navigate({ to: `/journal/${made.id}` });
            }}
          />
          <LinkButton to={`/journal/${draft.id}/edit`}>{t("core.classic.edit")}</LinkButton>
          <DeleteAction
            outlined
            name={name}
            done={t("core.classic.books.deleted")}
            run={async () => {
              await remove.mutateAsync({ id: draft.id });
              await navigate({ to: "/journal" });
            }}
          />
        </>
      }
    />
  );
}

function PostedView({ id }: { id: string }) {
  const t = useT();
  const entry = useCoreQuery("core.journal.get", { entry_id: id });
  const parties = useCoreQuery("core.party.list", { kind: "all" }).data ?? [];
  const reverse = useCoreMutation("core.journal.reverse");
  const data = entry.data;
  if (!data) return <Missing query={entry} back="/journal" />;
  const status: Status =
    data.state === "posted" ? "posted" : data.state === "draft" || data.state === "pending" ? "draft" : "void";
  const lines: ViewLine[] = data.lines
    // the exchange lines the books add by themselves are not part of what was written
    .filter((l) => !l.clearing)
    .map((l) => {
      const party = parties.find((p) => p.name === l.party);
      const unit = l.debit.unit;
      const value = (m: string) =>
        unit === baseUnit() ? BigInt(m) : (baseEquivalent(BigInt(m), unit, l.rate ?? "", baseUnit()) ?? BigInt(m));
      return {
        who: l.party ? `${party ? partyLabel(party) : l.party} (${t("core.classic.customer")})` : dashed(l.account),
        memo: l.memo,
        unit,
        debit: l.debit.minor,
        credit: l.credit.minor,
        baseDebit: value(l.debit.minor),
        baseCredit: value(l.credit.minor),
      };
    });
  return (
    <EntryPage
      number={data.number}
      date={data.date}
      memo={data.memo}
      status={status}
      lines={lines}
      actions={
        status === "posted" ? (
          <DeleteAction
            outlined
            name={data.number}
            label={t("core.classic.books.void")}
            question={t("core.classic.books.void_ask")}
            done={t("core.classic.books.voided")}
            run={() => reverse.mutateAsync({ entry_id: id, date: workingDate() })}
          />
        ) : null
      }
    />
  );
}

export function ClassicEntry() {
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const drafts = useCoreQuery("core.journal.draft_list", {});
  const found = drafts.data?.find((d) => d.id === id);
  // an approved or deleted draft leaves the list just before this page moves on: keep showing it till then
  const [held, setHeld] = useState(found);
  if (found && found !== held) setHeld(found);
  if (!drafts.data) return <Missing query={drafts} back="/journal" />;
  const draft = found ?? (held?.id === id ? held : undefined);
  // just saved: the list in hand is still the old one, so "not a draft" is not known yet
  if (!draft && drafts.isFetching && !drafts.isFetchedAfterMount) return null;
  return draft ? <DraftView draft={draft} /> : <PostedView key={id} id={id} />;
}
