import { intStr, type Party, type PartyKind, type StatementLine } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { FileText, HandCoins, Phone, Plus, UserPlus } from "lucide-react";
import { useState } from "react";
import {
  docPath,
  docTypeKey,
  moneyTone,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useFieldErrors,
  useMoney,
} from "../lib";
import { amountError, Facts, FormDialog, Panel, Screen, SelectField, TextField, toMinor } from "../ui";

const KINDS: readonly PartyKind[] = ["customer", "supplier", "both"];

/** New contact form with client-side and server-side validation. */
function ContactDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const create = useCoreMutation("core.party.create");
  const server = useFieldErrors(create.error);
  const [form, setForm] = useState({
    name: "",
    kind: "customer" as PartyKind,
    phone: "",
    city: "",
    credit: "",
    tax_id: "",
    address: "",
    notes: "",
  });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const creditKey = form.credit.trim() ? amountError(form.credit, "IQD", true) : null;
  const errors = {
    name: (tried && !form.name.trim() ? t("core.error.party.name_required") : null) ?? server.name ?? null,
    phone: tried && form.phone && !/^[+\d\s()-]{6,}$/.test(form.phone) ? t("core.validation.phone") : null,
    credit: tried && creditKey ? t(creditKey) : null,
  };

  const submit = () => {
    setTried(true);
    if (!form.name.trim() || errors.phone || creditKey) return;
    create.mutate(
      {
        name: form.name.trim(),
        kind: form.kind,
        phone: form.phone,
        city: form.city,
        credit_limit_minor: form.credit.trim() ? (toMinor(form.credit, "IQD") ?? intStr("0")) : null,
        tax_id: form.tax_id,
        address: form.address,
        notes: form.notes,
      },
      {
        onSuccess: (p) => {
          toast.add({ title: t("core.contact.created_toast", { name: p.name }), type: "success" });
          onClose();
          navigate({ to: "/contacts/$id", params: { id: p.id } });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("core.contact.new")}
      submitLabel={t("core.common.save")}
      pending={create.isPending}
      onSubmit={submit}
      wide
      testId="contact-dialog"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.contact.name")}
          value={form.name}
          onChange={(v) => set({ name: v })}
          required
          error={errors.name}
          autoFocus
          testId="contact-name"
        />
        <SelectField
          label={t("core.contact.kind")}
          value={form.kind}
          onChange={(v) => set({ kind: v as PartyKind })}
          options={KINDS.map((k) => ({ value: k, label: t(`core.party_kind.${k}`) }))}
        />
        <TextField
          label={t("core.contact.phone")}
          type="tel"
          value={form.phone}
          onChange={(v) => set({ phone: v })}
          error={errors.phone}
        />
        <TextField label={t("core.contact.city")} value={form.city} onChange={(v) => set({ city: v })} />
        <TextField
          label={t("core.contact.credit_limit")}
          value={form.credit}
          onChange={(v) => set({ credit: v })}
          inputMode="decimal"
          dir="ltr"
          hint={t("core.contact.credit_limit_hint")}
          error={errors.credit}
        />
        <TextField
          label={t("core.contact.tax_id")}
          value={form.tax_id}
          onChange={(v) => set({ tax_id: v })}
          dir="ltr"
        />
        <TextField
          className="md:col-span-2"
          label={t("core.contact.address")}
          value={form.address}
          onChange={(v) => set({ address: v })}
        />
        <TextField
          className="md:col-span-2"
          label={t("core.contact.notes")}
          value={form.notes}
          onChange={(v) => set({ notes: v })}
        />
      </div>
    </FormDialog>
  );
}

/** Customers and suppliers with balances, filters and a create dialog. */
export function ContactsScreen() {
  const t = useT();
  const money = useMoney();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const search = useSearch({ strict: false }) as { new?: string };
  const list = useCoreQuery("core.party.list", { kind: "all" });
  const [creatingState, setCreating] = useState(false);
  const creating = creatingState || Boolean(search.new);

  const close = () => {
    setCreating(false);
    if (search.new) navigate({ to: "/contacts", search: {}, replace: true });
  };

  const columns: DataColumn<Party>[] = [
    {
      id: "code",
      header: t("core.contact.code"),
      cell: (r) => (
        <bdi dir="ltr" className="text-muted-foreground">
          {r.code}
        </bdi>
      ),
      sortValue: (r) => r.code,
      hideable: true,
    },
    {
      id: "name",
      header: t("core.contact.name"),
      cell: (r) => <span className="font-medium">{r.name}</span>,
      sortValue: (r) => r.name,
    },
    {
      id: "kind",
      header: t("core.contact.kind"),
      cell: (r) => (
        <StatusChip tone={r.kind === "supplier" ? "info" : r.kind === "both" ? "brand" : "neutral"}>
          {t(`core.party_kind.${r.kind}`)}
        </StatusChip>
      ),
      sortValue: (r) => r.kind,
    },
    { id: "phone", header: t("core.contact.phone"), cell: (r) => <bdi dir="ltr">{r.phone}</bdi>, hideable: true },
    { id: "city", header: t("core.contact.city"), cell: (r) => r.city, sortValue: (r) => r.city, hideable: true },
    {
      id: "balance",
      header: t("core.contact.balance"),
      align: "end",
      cell: (r) => <Amount value={money.amount(r.balance)} tone={moneyTone(r.balance)} className="font-medium" />,
      sortValue: (r) => money.key(r.balance),
    },
  ];

  return (
    <Screen
      title={t("core.contact.title")}
      description={t("core.contact.description")}
      actions={
        <Button onClick={() => setCreating(true)} data-testid="contact-new">
          <UserPlus aria-hidden />
          {t("core.action.new_contact")}
        </Button>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        <DataTable
          testId="contact-table"
          caption={t("core.contact.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.name} ${r.code} ${r.phone} ${r.city}`}
          filters={[
            {
              id: "kind",
              label: t("core.contact.kind"),
              value: (r) => r.kind,
              options: KINDS.map((k) => ({ value: k, label: t(`core.party_kind.${k}`) })),
            },
            {
              id: "balance",
              label: t("core.contact.balance"),
              value: (r) =>
                BigInt(r.balance.minor) > 0n ? "owes_us" : BigInt(r.balance.minor) < 0n ? "we_owe" : "settled",
              options: (["owes_us", "we_owe", "settled"] as const).map((k) => ({
                value: k,
                label: t(`core.contact.filter.${k}`),
              })),
            },
          ]}
          initialSort={{ id: "name", desc: false }}
          onRowClick={(r) => navigate({ to: "/contacts/$id", params: { id: r.id } })}
          emptyText={t("core.contact.empty")}
        />
      </QueryState>
      {creating ? <ContactDialog onClose={close} /> : null}
    </Screen>
  );
}

/** A contact: details, running statement and module panels (e.g. gold balance). */
export function ContactScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const registry = useModules();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const st = useCoreQuery("core.party.statement", { id });
  const d = st.data;
  const panels = registry.enabled.flatMap((m) => m.partyPanels ?? []);
  const p = d?.party;

  return (
    <Screen
      title={p?.name ?? t("core.common.loading")}
      leading={p ? <StatusChip tone="neutral">{t(`core.party_kind.${p.kind}`)}</StatusChip> : null}
      actions={
        p ? (
          <>
            {p.kind !== "supplier" ? (
              <Button render={<Link to="/sales/new" />}>
                <Plus aria-hidden />
                {t("core.action.new_sale")}
              </Button>
            ) : null}
            <Button
              variant="outline"
              render={<Link to="/money" search={{ new: p.kind === "supplier" ? "payment" : "receipt", party: p.id }} />}
            >
              <HandCoins aria-hidden />
              {t(p.kind === "supplier" ? "core.action.pay" : "core.action.receive")}
            </Button>
          </>
        ) : null
      }
    >
      <QueryState
        pending={st.isPending}
        error={st.error ? errorText(st.error) : null}
        onRetry={() => st.refetch()}
        rows={6}
      >
        {d && p ? (
          <>
            <Panel>
              <Facts
                items={[
                  {
                    label: t("core.contact.balance"),
                    value: (
                      <Amount
                        value={money.amount(p.balance)}
                        unit={fmt.currency(p.balance.unit)}
                        tone={moneyTone(p.balance)}
                        className="text-h3"
                      />
                    ),
                  },
                  {
                    label: t("core.contact.phone"),
                    value: p.phone ? (
                      <a
                        href={`tel:${p.phone}`}
                        className="inline-flex items-center gap-1.5 text-brand-text hover:underline"
                      >
                        <Phone aria-hidden className="size-3.5" />
                        <bdi dir="ltr">{p.phone}</bdi>
                      </a>
                    ) : (
                      t("core.common.none")
                    ),
                  },
                  { label: t("core.contact.city"), value: p.city || t("core.common.none") },
                  {
                    label: t("core.contact.credit_limit"),
                    value: p.credit_limit ? (
                      <Amount value={money.amount(p.credit_limit)} />
                    ) : (
                      t("core.contact.no_limit")
                    ),
                  },
                ]}
              />
            </Panel>
            {panels.length > 0 ? (
              <div className="grid gap-4 md:grid-cols-2">
                {panels.map((Panel_, n) => (
                  <Panel_ key={n} partyId={p.id} />
                ))}
              </div>
            ) : null}
            <Panel title={t("core.contact.statement")} testId="contact-statement">
              <StatementTable
                lines={d.lines}
                opening={d.opening}
                totalDebit={d.total_debit}
                totalCredit={d.total_credit}
              />
            </Panel>
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}

function StatementTable({
  lines,
  opening,
  totalDebit,
  totalCredit,
}: {
  lines: StatementLine[];
  opening: Party["balance"];
  totalDebit: Party["balance"];
  totalCredit: Party["balance"];
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  if (lines.length === 0)
    return (
      <p className="flex items-center gap-2 py-6 text-muted-foreground">
        <FileText aria-hidden className="size-4" />
        {t("core.contact.statement_empty")}
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("core.invoice.date")}</TableHead>
            <TableHead>{t("core.invoice.number")}</TableHead>
            <TableHead>{t("core.money.kind")}</TableHead>
            <TableHead className="text-end">{t("core.report.col.debit")}</TableHead>
            <TableHead className="text-end">{t("core.report.col.credit")}</TableHead>
            <TableHead className="text-end">{t("core.contact.balance")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow className="text-muted-foreground">
            <TableCell colSpan={5}>{t("core.contact.opening")}</TableCell>
            <TableCell className="text-end">
              <Amount value={money.amount(opening)} />
            </TableCell>
          </TableRow>
          {lines.map((l, n) => {
            const path = docPath({ type: l.doc_type, id: l.doc_id });
            return (
              <TableRow key={`${l.doc_no}-${n}`}>
                <TableCell>{fmt.date(l.date)}</TableCell>
                <TableCell>
                  {path ? (
                    <Link to={path} className="text-brand-text hover:underline">
                      <bdi dir="ltr">{l.doc_no}</bdi>
                    </Link>
                  ) : (
                    <bdi dir="ltr">{l.doc_no}</bdi>
                  )}
                </TableCell>
                <TableCell>{t(docTypeKey(l.doc_type))}</TableCell>
                <TableCell className="text-end">
                  {l.debit.minor !== "0" ? <Amount value={money.amount(l.debit)} tone="debit" /> : null}
                </TableCell>
                <TableCell className="text-end">
                  {l.credit.minor !== "0" ? <Amount value={money.amount(l.credit)} tone="credit" /> : null}
                </TableCell>
                <TableCell className="text-end">
                  <Amount value={money.amount(l.balance)} className="font-medium" />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
        <TableFooter>
          <TableRow className="font-semibold">
            <TableCell colSpan={3}>{t("core.report.col.total")}</TableCell>
            <TableCell className="text-end">
              <Amount value={money.amount(totalDebit)} />
            </TableCell>
            <TableCell className="text-end">
              <Amount value={money.amount(totalCredit)} />
            </TableCell>
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}
