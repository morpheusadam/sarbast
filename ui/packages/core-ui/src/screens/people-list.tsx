import type { Money, Party, PartyPageInput, PartyTab } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Input,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  ToggleGroup,
  ToggleGroupItem,
} from "@sarbast/ui-kit";
import { Link, useNavigate } from "@tanstack/react-router";
import { BellRing, ChevronLeft, ChevronRight, Phone, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { moneyTone, useCoreQuery, useErrorText, useMoney } from "../lib";
import { SelectField } from "../ui";
import { useSeesCost } from "./staff";

const PAGE = 25;
const TABS = ["all", "owes_us", "we_owe", "settled"] as const;
const SORTS = ["debt", "name", "code"] as const;
const KINDS = ["all", "customer", "supplier", "both", "employee", "other"] as const;

/** Text typed in a search box, handed on once the typing rests. */
function useRested(text: string): string {
  const [rested, setRested] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setRested(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  return rested;
}

export function Pager({
  page,
  total,
  size,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  onPage: (page: number) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages < 2) return null;
  return (
    <nav className="flex items-center justify-center gap-3" aria-label={t("core.shop.pages")}>
      <Button
        variant="outline"
        size="icon"
        className="size-11"
        disabled={page === 0}
        aria-label={t("core.shop.page_before")}
        onClick={() => onPage(page - 1)}
      >
        <ChevronRight aria-hidden className="ltr:rotate-180" />
      </Button>
      <span className="text-small">
        {t("core.shop.page_of", { page: fmt.number(page + 1), pages: fmt.number(pages) })}
      </span>
      <Button
        variant="outline"
        size="icon"
        className="size-11"
        disabled={page + 1 >= pages}
        aria-label={t("core.shop.page_after")}
        onClick={() => onPage(page + 1)}
        data-testid="page-next"
      >
        <ChevronLeft aria-hidden className="ltr:rotate-180" />
      </Button>
    </nav>
  );
}

/** Every currency a person holds, each said in words: owes us or we owe. */
function Balances({ cells }: { cells: readonly Money[] }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  if (cells.length === 0) return <span className="text-muted-foreground">{t("core.people.settled")}</span>;
  return (
    <span className="flex flex-col items-end gap-0.5">
      {cells.map((m) => {
        const ours = !m.minor.startsWith("-");
        return (
          <span key={m.unit} className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-caption text-muted-foreground">
              {t(ours ? "core.people.they_owe" : "core.people.we_owe")}
            </span>
            <Amount
              value={money.amount({ ...m, minor: m.minor.replace("-", "") } as Money)}
              unit={fmt.currency(m.unit)}
              tone={moneyTone(m)}
            />
          </span>
        );
      })}
    </span>
  );
}

function PhoneLink({ phone }: { phone: string }) {
  const t = useT();
  if (!phone) return null;
  return (
    <a
      href={`tel:${phone}`}
      className="inline-flex min-h-11 items-center gap-2 text-brand-text"
      aria-label={t("core.people.call", { phone })}
      onClick={(e) => e.stopPropagation()}
    >
      <Phone aria-hidden className="size-4" />
      <bdi dir="ltr">{phone}</bdi>
    </a>
  );
}

function EmailLink({ email }: { email: string | undefined }) {
  if (!email) return null;
  return (
    <a
      href={`mailto:${email}`}
      className="inline-flex min-h-11 max-w-64 items-center text-small text-muted-foreground"
      onClick={(e) => e.stopPropagation()}
    >
      <bdi dir="ltr" className="truncate">
        {email}
      </bdi>
    </a>
  );
}

function Totals({ label, cells, testId }: { label: string; cells: readonly Money[]; testId: string }) {
  const fmt = useFormat();
  const money = useMoney();
  const t = useT();
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4" data-testid={testId}>
      <p className="text-caption text-muted-foreground">{label}</p>
      {cells.length === 0 ? (
        <p className="text-muted-foreground">{t("core.people.nothing")}</p>
      ) : (
        <ul className="flex flex-wrap gap-x-5 gap-y-1 font-semibold">
          {cells.map((m) => (
            <li key={m.unit}>
              <Amount value={money.amount(m)} unit={fmt.currency(m.unit)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The shop's list of people: paged, filtered and sorted by the server, so it stays fast with thousands. */
export function PeopleList() {
  const t = useT();
  const fmt = useFormat();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const [tab, setTab] = useState<PartyTab>("all");
  const [sort, setSort] = useState<NonNullable<PartyPageInput["sort"]>>("debt");
  const [kind, setKind] = useState<NonNullable<PartyPageInput["kind"]>>("all");
  const [group, setGroup] = useState("");
  const [hidden, setHidden] = useState(false);
  const [text, setText] = useState("");
  const q = useRested(text);
  const [page, setPage] = useState(0);
  const narrow = `${q}|${tab}|${kind}|${group}|${hidden}`;
  const [seen, setSeen] = useState(narrow);
  if (seen !== narrow) {
    setSeen(narrow);
    setPage(0);
  }

  const list = useCoreQuery("core.party.page", {
    tab,
    sort,
    kind,
    hidden,
    ...(q ? { q } : {}),
    ...(group ? { group } : {}),
    limit: PAGE,
    offset: page * PAGE,
  });
  // following up promises, and what the shop owes, are the owner's
  const full = useSeesCost();
  const follow = useCoreQuery("core.party.followups", { limit: 1, promised_only: true }, full);
  const data = list.data;
  const due = follow.data?.promised_due ?? 0;
  const href = (p: Party) => `/contacts/${p.id}`;

  return (
    <div className="flex flex-col gap-4">
      {due > 0 ? (
        <Link
          to="/contacts/follow-ups"
          className="flex min-h-11 items-center gap-3 rounded-xl border bg-muted p-3 font-medium"
          data-testid="promise-banner"
        >
          <BellRing aria-hidden className="size-5" />
          {t("core.people.promises_due", { count: fmt.number(due) })}
        </Link>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <Totals label={t("core.people.total_owed_us")} cells={data?.owes_us ?? []} testId="total-owes-us" />
        {full ? (
          <Totals label={t("core.people.total_we_owe")} cells={data?.we_owe ?? []} testId="total-we-owe" />
        ) : null}
      </div>
      <ToggleGroup
        aria-label={t("core.contact.balance")}
        className="flex-wrap justify-start"
        value={[tab]}
        onValueChange={(v) => {
          const next = v.at(-1) as PartyTab | undefined;
          if (next) setTab(next);
        }}
      >
        {TABS.map((k) => (
          <ToggleGroupItem key={k} value={k} className="min-h-11 px-3" data-testid={`tab-${k}`}>
            {t(`core.people.tab.${k}`)}
            {data ? <span className="ms-1.5 text-muted-foreground">{fmt.number(data.counts[k])}</span> : null}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search aria-hidden className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            className="h-11 ps-9"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t("core.people.search")}
            aria-label={t("core.people.search")}
            data-testid="people-search"
          />
        </div>
        <SelectField
          label={t("core.people.sort")}
          value={sort}
          onChange={(v) => setSort(v as typeof sort)}
          options={SORTS.map((s) => ({ value: s, label: t(`core.people.sort_by.${s}`) }))}
          testId="people-sort"
        />
        <SelectField
          label={t("core.contact.kind")}
          value={kind}
          onChange={(v) => setKind(v as typeof kind)}
          options={KINDS.map((k) => ({
            value: k,
            label: k === "all" ? t("core.people.any_kind") : t(`core.party_kind.${k}`),
          }))}
          testId="people-kind"
        />
        {data?.groups.length ? (
          <SelectField
            label={t("core.contact.group")}
            value={group || "*"}
            onChange={(v) => setGroup(v === "*" ? "" : v)}
            options={[
              { value: "*", label: t("core.people.any_group") },
              ...data.groups.map((g) => ({ value: g, label: g })),
            ]}
            testId="people-group"
          />
        ) : null}
        <Button
          variant={hidden ? "secondary" : "ghost"}
          className="h-11"
          aria-pressed={hidden}
          onClick={() => setHidden(!hidden)}
        >
          {t("core.people.show_hidden")}
        </Button>
      </div>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        {data?.rows.length ? (
          <>
            <ul className="divide-y rounded-xl border bg-card md:hidden">
              {data.rows.map((p) => (
                <li key={p.id} className="p-3">
                  <Link to={href(p)} className="flex min-h-11 items-start justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium">{p.name}</span>
                      {p.active ? null : <StatusChip tone="neutral">{t("core.people.inactive")}</StatusChip>}
                    </span>
                    <Balances cells={p.balances ?? []} />
                  </Link>
                  <PhoneLink phone={p.phone} />
                  <EmailLink email={p.profile?.email} />
                </li>
              ))}
            </ul>
            <div className="overflow-x-auto rounded-xl border bg-card max-md:hidden">
              <Table data-testid="people-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("core.contact.code")}</TableHead>
                    <TableHead>{t("core.contact.name")}</TableHead>
                    <TableHead>{t("core.contact.phone")}</TableHead>
                    <TableHead className="max-lg:hidden">{t("core.profile.email")}</TableHead>
                    <TableHead className="text-end">{t("core.contact.balance")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.rows.map((p) => (
                    <TableRow key={p.id} className="cursor-pointer" onClick={() => navigate({ to: href(p) })}>
                      <TableCell>
                        <bdi dir="ltr">{p.code}</bdi>
                      </TableCell>
                      <TableCell>
                        <Link
                          to={href(p)}
                          className="font-medium text-brand-text underline-offset-4 hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {p.name}
                        </Link>
                        {p.active ? null : (
                          <StatusChip tone="neutral" className="ms-2">
                            {t("core.people.inactive")}
                          </StatusChip>
                        )}
                      </TableCell>
                      <TableCell>
                        <PhoneLink phone={p.phone} />
                      </TableCell>
                      <TableCell className="max-lg:hidden">
                        <EmailLink email={p.profile?.email} />
                      </TableCell>
                      <TableCell className="text-end">
                        <Balances cells={p.balances ?? []} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Pager page={page} total={data.total} size={PAGE} onPage={setPage} />
          </>
        ) : (
          <p
            className="rounded-xl border border-dashed p-10 text-center text-muted-foreground"
            data-testid="people-empty"
          >
            {t(q || tab !== "all" || group || kind !== "all" ? "core.people.no_match" : "core.people.empty")}
          </p>
        )}
      </QueryState>
    </div>
  );
}
