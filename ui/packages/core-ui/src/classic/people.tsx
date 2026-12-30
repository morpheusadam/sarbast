import { intStr, type Money, type Party, type PortalStatus } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, FormField, QueryState, StatusChip, Textarea, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney } from "../lib";
import { amountError, plainAmount, Screen, SelectField, TextField, toMinor } from "../ui";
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

type Tab = "all" | "debtor" | "creditor";
const TABS: readonly Tab[] = ["all", "debtor", "creditor"];
const APPROVALS: readonly PortalStatus[] = ["pending", "approved", "rejected"];

/** Positive cells are what the contact owes, negative what the shop owes; a zero one says nothing. */
export function Balance({ cells }: { cells: readonly Money[] }) {
  const t = useT();
  const money = useMoney();
  const lines = cells.filter((m) => BigInt(m.minor) !== 0n);
  if (!lines.length) return <span className="text-muted-foreground">{t("core.classic.people.settled")}</span>;
  return (
    <>
      {lines.map((m) => {
        const owes = !m.minor.startsWith("-");
        return (
          <div key={m.unit} className={owes ? "text-loss" : "text-info"}>
            {t(owes ? "core.classic.people.debtor" : "core.classic.people.creditor")}{" "}
            {money.full(owes ? m : { ...m, minor: intStr(-BigInt(m.minor)) })}
          </div>
        );
      })}
    </>
  );
}

/** The balance of every contact in each currency it has money in, the books' own first. */
export function useCells(): (party: Party) => Money[] {
  const foreign = useCoreQuery("core.party.foreign_balances", {}).data;
  return (party) => [party.balance, ...(foreign?.find((f) => f.party_id === party.id)?.balance ?? [])];
}

/** What is owed one way, per currency; the books' own is always there. */
function totalsOf(cells: readonly Money[], sign: 1n | -1n): Money[] {
  const by = new Map<string, bigint>([[baseUnit(), 0n]]);
  for (const m of cells) {
    const n = BigInt(m.minor) * sign;
    if (n > 0n) by.set(m.unit, (by.get(m.unit) ?? 0n) + n);
  }
  return [...by].map(([unit, n]) => ({ unit, minor: intStr(n) }));
}

export function TotalCard({ label, amounts, note }: { label: string; amounts: readonly string[]; note?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-small text-muted-foreground">{label}</div>
      {amounts.map((a) => (
        <div key={a} className="mt-1 text-h2 font-bold tabular-nums">
          {a}
        </div>
      ))}
      {note ? <div className="mt-1 text-caption text-muted-foreground">{note}</div> : null}
    </div>
  );
}

export function ApprovalChip({ status, short }: { status: PortalStatus; short?: boolean }) {
  const t = useT();
  const tone = status === "approved" ? "profit" : status === "pending" ? "warning" : "loss";
  const key = status === "pending" && !short ? "waiting" : status;
  return <StatusChip tone={tone}>{t(`core.classic.people.status.${key}`)}</StatusChip>;
}

/** Approve and reject a sign-up, with the old program's messages. */
function Decide({ id, name }: { id: string; name: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const approve = useCoreMutation("core.portal.registration_approve");
  const reject = useCoreMutation("core.portal.registration_reject");
  const busy = approve.isPending || reject.isPending;
  const done = (title: string) => toast.add({ title, type: "success" });
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <>
      <RowAction
        name={name}
        onClick={() =>
          busy
            ? undefined
            : approve.mutate({ id }, { onSuccess: () => done(t("core.classic.people.approved_toast")), onError: fail })
        }
      >
        {t("core.classic.people.approve")}
      </RowAction>
      <RowAction
        name={name}
        onClick={() =>
          busy
            ? undefined
            : reject.mutate(
                { id, reason: "" },
                { onSuccess: () => done(t("core.classic.people.rejected_toast")), onError: fail },
              )
        }
      >
        {t("core.classic.people.reject")}
      </RowAction>
    </>
  );
}

function RegisterLink() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const url = useCoreQuery("core.portal.settings", {}).data?.register_url;
  const copy = () => {
    // without a public address there is no link to give; the portal page is where it is set
    if (!url) return void navigate({ to: "/portal" });
    void navigator.clipboard?.writeText(url).then(() => toast.add({ title: t("core.portal.copied"), type: "success" }));
  };
  return (
    <Button variant="outline" onClick={copy}>
      {t("core.classic.people.copy_register")}
    </Button>
  );
}

interface Row {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  cells: Money[];
  approval: PortalStatus;
  active: boolean;
  day: string;
}

export function ClassicPeople() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { new?: string };
  const list = useCoreQuery("core.party.list", { all: true, sort: "newest" });
  const cellsOf = useCells();
  const pending = useCoreQuery("core.portal.registration_list", { status: "pending" }).data?.items ?? [];
  const rejected = useCoreQuery("core.portal.registration_list", { status: "rejected" }).data?.items ?? [];
  const remove = useCoreMutation("core.party.delete");
  const [tab, setTab] = useState<Tab>("all");
  const [pick, setPick] = useState("");
  const [approval, setApproval] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (search.new) void navigate({ to: "/contacts/new", replace: true });
  }, [search.new, navigate]);

  const parties: Row[] = (list.data ?? []).map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    email: p.profile?.email ?? "",
    phone: p.phone,
    cells: cellsOf(p),
    approval: "approved",
    active: p.active,
    day: p.created_on,
  }));
  const signups: Row[] = [...pending, ...rejected].map((r) => ({
    id: r.id,
    code: "",
    name: r.name,
    email: r.email ?? "",
    phone: r.mobile,
    cells: [],
    approval: r.status,
    active: false,
    day: r.created_at.slice(0, 10),
  }));
  const sign = tab === "debtor" ? 1n : -1n;
  const base = (r: Row) => {
    const n = BigInt(r.cells[0]?.minor ?? "0");
    return n < 0n ? -n : n;
  };
  let rows = [...signups, ...parties]
    .sort((a, b) => b.day.localeCompare(a.day))
    .filter((r) => !approval || r.approval === approval);
  if (tab !== "all")
    rows = rows
      .filter((r) => r.cells.some((m) => BigInt(m.minor) * sign > 0n))
      .sort((a, b) => (base(a) < base(b) ? 1 : base(a) > base(b) ? -1 : 0));
  const all = parties.flatMap((r) => r.cells);
  const apply = (value: string) => {
    setApproval(value);
    setPage(1);
  };

  const columns: Column<Row>[] = [
    { key: "code", label: t("core.classic.code"), cell: (r) => <bdi dir="ltr">{r.code || "-"}</bdi> },
    { key: "name", label: t("core.classic.name"), cell: (r) => r.name },
    { key: "email", label: t("core.classic.email"), cell: (r) => r.email || "-" },
    { key: "phone", label: t("core.classic.phone"), cell: (r) => <bdi dir="ltr">{r.phone || "-"}</bdi> },
    { key: "balance", label: t("core.classic.people.balance_column"), cell: (r) => <Balance cells={r.cells} /> },
    {
      key: "approval",
      label: t("core.classic.people.approval"),
      cell: (r) => <ApprovalChip status={r.approval} short />,
    },
    { key: "status", label: t("core.classic.status"), cell: (r) => <ActiveChip active={r.active} /> },
  ];
  return (
    <Screen
      title={t("core.classic.people.title")}
      description={<CompanyLine />}
      actions={
        <>
          <RegisterLink />
          <LinkButton to="/contacts/new" primary testId="contact-new">
            {`+ ${t("core.classic.people.new")}`}
          </LinkButton>
        </>
      }
      testId="classic-people"
    >
      {pending.length ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-4">
          <span>{t("core.classic.people.pending_banner", { count: fmt.number(String(pending.length)) })}</span>
          <Button
            variant="outline"
            onClick={() => {
              setPick("pending");
              apply("pending");
            }}
          >
            {t("core.classic.people.show_pending")}
          </Button>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <TotalCard
          label={t("core.classic.people.total_debtors")}
          amounts={totalsOf(all, 1n).map((m) => fmt.money(m))}
        />
        <TotalCard
          label={t("core.classic.people.total_creditors")}
          amounts={totalsOf(all, -1n).map((m) => fmt.money(m))}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {TABS.map((k) => (
          <Button
            key={k}
            variant={tab === k ? "default" : "outline"}
            aria-pressed={tab === k}
            onClick={() => {
              setTab(k);
              setPage(1);
            }}
          >
            {t(`core.classic.people.tab.${k}`)}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4">
        <SelectField
          label={t("core.classic.people.approval_filter")}
          value={pick}
          onChange={setPick}
          options={[
            { value: "", label: t("core.classic.all") },
            ...APPROVALS.map((a) => ({
              value: a,
              label: t(`core.classic.people.status.${a === "pending" ? "waiting" : a}`),
            })),
          ]}
          className="w-60"
        />
        <Button onClick={() => apply(pick)}>{t("core.classic.filter")}</Button>
        <Button
          variant="outline"
          onClick={() => {
            setPick("");
            setTab("all");
            apply("");
          }}
        >
          {t("core.classic.clear")}
        </Button>
      </div>
      <QueryState pending={list.isPending} error={list.error ? errorText(list.error) : null}>
        <ListTable
          rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
          columns={columns}
          rowKey={(r) => r.id}
          page={page}
          total={rows.length}
          onPage={setPage}
          testId="people-table"
          empty={{
            title: t("core.classic.people.empty"),
            action: (
              <LinkButton to="/contacts/new" primary>
                {t("core.classic.people.create_new")}
              </LinkButton>
            ),
          }}
          actions={(r) =>
            r.approval === "approved" ? (
              <>
                <RowAction to={`/contacts/${r.id}`} name={r.name}>
                  {t("core.classic.view")}
                </RowAction>
                <RowAction to={`/contacts/${r.id}/statement`} name={r.name}>
                  {t("core.classic.people.statement")}
                </RowAction>
                <RowAction to={`/contacts/${r.id}/edit`} name={r.name}>
                  {t("core.classic.edit")}
                </RowAction>
                <DeleteAction
                  name={r.name}
                  run={() => remove.mutateAsync({ id: r.id })}
                  done={t("core.classic.people.deleted")}
                />
              </>
            ) : r.approval === "pending" ? (
              <Decide id={r.id} name={r.name} />
            ) : null
          }
        />
      </QueryState>
    </Screen>
  );
}

export function ClassicPersonNew() {
  return <PersonForm />;
}

export function ClassicPersonEdit() {
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const query = useCoreQuery("core.party.list", { all: true, staff: true });
  const found = query.data?.find((p) => p.id === id);
  return found ? <PersonForm key={found.id} party={found} /> : <Missing query={query} back="/contacts" />;
}

function PersonForm({ party }: { party?: Party }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const addressId = useId();
  const create = useCoreMutation("core.party.create");
  const update = useCoreMutation("core.party.update");
  const server = useFieldErrors(create.error ?? update.error);
  const next = useCoreQuery("core.shop.next_number", { kind: "party" }, !party).data?.number;
  const [name, setName] = useState(party?.name ?? "");
  const [email, setEmail] = useState(party?.profile?.email ?? "");
  const [phone, setPhone] = useState(party?.phone ?? "");
  const [taxId, setTaxId] = useState(party?.tax_id ?? "");
  const [credit, setCredit] = useState(party?.credit_limit ? plainAmount(party.credit_limit) : "");
  const [active, setActive] = useState(party?.active ?? true);
  const [address, setAddress] = useState(party?.address ?? "");
  const [tried, setTried] = useState(false);
  const unit = baseUnit();
  const creditError = credit.trim() ? amountError(credit, unit, true) : null;
  const emailError =
    email.trim() && !/^[^\s@]+@[^\s@]+$/.test(email.trim()) ? t("core.classic.people.bad_email") : null;
  const pending = create.isPending || update.isPending;

  const submit = () => {
    setTried(true);
    if (!name.trim() || creditError || emailError || pending) return;
    // the old form's zero means "no limit", which here is an empty one
    const limit = credit.trim() ? toMinor(credit, unit) : null;
    const input = {
      name: name.trim(),
      phone: phone.trim(),
      tax_id: taxId.trim(),
      address: address.trim(),
      credit_limit_minor: limit === "0" ? null : limit,
    };
    const after = {
      onSuccess: () => {
        toast.add({ title: t(party ? "core.classic.people.saved" : "core.classic.people.created"), type: "success" });
        void navigate({ to: "/contacts" });
      },
      onError: (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    };
    const mail = email.trim();
    if (!party)
      create.mutate(
        { ...input, kind: "both", city: "", notes: "", ...(mail ? { profile: { email: mail } } : {}) },
        after,
      );
    else
      update.mutate(
        {
          ...input,
          id: party.id,
          active,
          // what this form does not show is sent back as it was
          kind: party.kind,
          city: party.city,
          notes: party.notes,
          phone2: party.phone2,
          phone3: party.phone3,
          phone4: party.phone4,
          group: party.group,
          roles: party.roles,
          profile: { ...party.profile, email: mail },
        },
        after,
      );
  };
  return (
    <FormPage
      title={t(party ? "core.classic.people.edit" : "core.classic.people.create_new")}
      submitLabel={t(party ? "core.classic.save_changes" : "core.classic.people.create")}
      cancelTo="/contacts"
      pending={pending}
      onSubmit={submit}
      testId="contact-form"
    >
      {party ? null : (
        <AutoField label={t("core.classic.people.code")} value={next} hint={t("core.classic.auto_hint")} />
      )}
      <TextField
        label={t("core.classic.name")}
        value={name}
        onChange={setName}
        required
        autoFocus
        noExample
        error={(tried && !name.trim() ? t("core.validation.required") : null) ?? server.name}
        testId="contact-name"
      />
      <TextField
        label={t("core.classic.email")}
        value={email}
        onChange={setEmail}
        dir="ltr"
        noExample
        error={tried ? emailError : null}
      />
      <TextField label={t("core.classic.phone")} value={phone} onChange={setPhone} noExample error={server.phone} />
      <TextField label={t("core.classic.people.tax_id")} value={taxId} onChange={setTaxId} noExample />
      <TextField
        label={t("core.classic.people.credit_limit", { unit: fmt.currency(unit) })}
        value={credit}
        onChange={setCredit}
        inputMode="decimal"
        noExample
        error={tried && creditError ? t(creditError) : null}
      />
      {party ? <CheckField label={t("core.classic.active")} checked={active} onChange={setActive} /> : null}
      <FormField label={t("core.classic.address")} htmlFor={addressId}>
        <Textarea id={addressId} rows={3} value={address} onChange={(e) => setAddress(e.target.value)} />
      </FormField>
    </FormPage>
  );
}
