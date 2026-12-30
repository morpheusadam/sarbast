import {
  decStr,
  intStr,
  type Invoice,
  type InvoiceDraft,
  type InvoiceTender,
  isOverLimit,
  isoDate,
  type Item,
  type MoneyAccount,
  parseUserDecimal,
  type Party,
  type Settings,
  toUserDecimal,
  type Warehouse,
} from "@sarbast/client-core";
import { baseUnit, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { type FormEvent, useId, useRef, useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useQuotedRates, workingDate } from "../lib";
import { linesOf } from "../screens/shop-invoice";
import { convertMinor, invoiceSum, type ShopLine } from "../shop-invoice-math";
import { FormDialog, Screen, SelectField, TextField, walkFormEnter } from "../ui";
import {
  balanceOf,
  baseOf,
  type InvoiceState,
  type Kind,
  stateKey,
  stateOf,
  useNamedParties,
  usePayAccounts,
} from "./invoice-common";
import { fieldId, firstBlank, InvoiceLines, type LineDesk, type LineRow, workOut } from "./invoice-lines";
import { noAnswers, SettleDialog, type SettleBill, useSettle, useSettleProblem } from "./invoice-settle";
import { AutoField, CompanyLine, LinkButton, Missing } from "./kit";
import { NotesField, useCurrencyName } from "./money-common";
import { QuickPartyDialog } from "./quick-party";

export const ClassicSaleNew = () => <InvoiceGate kind="sale" />;
export const ClassicPurchaseNew = () => <InvoiceGate kind="purchase" />;

export function ClassicInvoiceEdit() {
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const inv = useCoreQuery("core.invoice.get", { id });
  const d = inv.data;
  if (!d) return <Missing query={inv} back="/sales" />;
  return <InvoiceGate key={d.id} kind={d.kind.startsWith("sale") ? "sale" : "purchase"} old={d} />;
}

interface Desk {
  settings: Settings;
  items: Item[];
  parties: Party[];
  accounts: MoneyAccount[];
  warehouses: Warehouse[];
  units: string[];
}

/** The form opens once everything it takes its first values from is here. */
function InvoiceGate({ kind, old }: { kind: Kind; old?: Invoice }) {
  const settings = useCoreQuery("core.settings.get", {});
  const items = useCoreQuery("core.item.list", {});
  const warehouses = useCoreQuery("core.warehouse.list", {});
  const currencies = useCoreQuery("core.currency.list", {});
  const parties = useNamedParties();
  const accounts = usePayAccounts();
  if (
    !settings.data ||
    !items.data ||
    !warehouses.data ||
    parties.pending ||
    accounts.pending ||
    currencies.isPending
  ) {
    const failed = [settings, items, warehouses].find((q) => q.error);
    return failed ? <Missing query={failed} back="/sales" /> : null;
  }
  const kept = (currencies.data ?? []).filter((c) => c.active).map((c) => c.code);
  const units = [
    ...new Set([
      baseUnit(),
      ...kept,
      ...accounts.list.map((a) => a.balance.unit),
      ...(old?.owed_unit ? [old.owed_unit] : []),
    ]),
  ];
  const desk: Desk = {
    settings: settings.data,
    items: items.data,
    parties: parties.list,
    accounts: accounts.list,
    warehouses: warehouses.data.filter((w) => w.active),
    units,
  };
  return <InvoiceForm start={kind} old={old} desk={desk} />;
}

function InvoiceForm({ start, old, desk }: { start: Kind; old?: Invoice; desk: Desk }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const name = useCurrencyName();
  const formId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const home = baseUnit();
  const { settings, accounts, parties, warehouses } = desk;
  const main = warehouses.find((w) => w.is_default)?.id ?? "";
  const companyTax = settings.profile.tax_rate_pct ?? "0";
  const oneTax = settings.sales?.tax_mode === "invoice";
  const today = todayIso();
  const was = old ? stateOf(old, today) : undefined;

  const [kind, setKind] = useState<Kind>(start);
  const [partyId, setPartyId] = useState(() => parties.find((p) => p.id === old?.party_id)?.id ?? "");
  const [unit, setUnit] = useState(old?.owed_unit || home);
  /** null = the rate of the day. */
  const [rate, setRate] = useState<string | null>(old?.owed_unit && old.rate ? toUserDecimal(old.rate) : null);
  const [date, setDate] = useState<string>(() => old?.date ?? workingDate());
  const [due, setDue] = useState<string>(() => old?.due_date ?? workingDate());
  const [tax, setTax] = useState(() => toUserDecimal(old?.lines[0]?.input?.tax_rate ?? companyTax));
  const [notes, setNotes] = useState(old?.notes ?? "");
  const [status, setStatus] = useState<InvoiceState>(was ?? "draft");
  const [lines, setLines] = useState<ShopLine[]>(() =>
    old
      ? linesOf(old).map((l, n) => {
          const from = old.lines[n];
          const own = desk.items.find((i) => i.id === l.item)?.tax_rate;
          return {
            ...l,
            words: from?.input?.description || from?.description || from?.item_name || "",
            warehouse: from?.input?.warehouse_id || from?.warehouse_id || old.warehouse_id || main,
            tax: l.tax || toUserDecimal(from?.tax_rate ?? own ?? companyTax),
          };
        })
      : [],
  );
  const [tried, setTried] = useState(false);
  const [lineError, setLineError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [quickParty, setQuickParty] = useState(false);
  const [settling, setSettling] = useState(false);
  const [answers, setAnswers] = useState(() => noAnswers(date, due));
  const [asked, setAsked] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [overLimit, setOverLimit] = useState<{ message: string; confirm: () => void } | null>(null);
  const save = useCoreMutation("core.invoice.save");
  const cancel = useCoreMutation("core.invoice.void");
  const next = useCoreQuery("core.shop.next_number", { kind }, !old || kind !== start).data?.number;

  const items = new Map(desk.items.map((i) => [i.id, i]));
  const foreign = [
    ...new Set([
      ...desk.units,
      ...lines.flatMap((l) => [items.get(l.item)?.price.unit ?? home, items.get(l.item)?.cost.unit ?? home]),
    ]),
  ].filter((u) => u !== home);
  const quoted = useQuotedRates(foreign, isoDate(date)).rows;
  const dayRate = (u: string) => quoted.find((r) => r.code === u)?.rate ?? "";
  /** The currency the one rate field is about: the invoice's own, else the dollar the goods may be priced in. */
  const rated = unit !== home ? unit : foreign.includes("USD") ? "USD" : (foreign[0] ?? "");
  const rateOf = (u: string) => (u === rated && rate !== null ? (parseUserDecimal(rate) ?? "") : dayRate(u));

  const lineDesk: LineDesk = {
    kind,
    unit,
    items,
    warehouses,
    mainWarehouse: main,
    lineTax: !oneTax,
    companyTax,
    inDoc: (minor, from) => convertMinor(minor, from, unit, home, rateOf),
  };
  const rows = workOut(lines, lineDesk);
  const taxOf = (l: ShopLine) => parseUserDecimal(oneTax ? tax : l.tax) ?? "0";
  const rowTotal = (r: LineRow) => (oneTax ? r.sum.net : invoiceSum([r.sum], 0n, [taxOf(r.l)]).total);
  // told on the fuller screens only; an edit here must not lose it
  const whole = BigInt(old?.spread_minor ?? "0");
  const total = invoiceSum(
    rows.map((r) => r.sum),
    whole,
    rows.map((r) => taxOf(r.l)),
  ).total;

  const named = partyId !== "";
  const bill: SettleBill = {
    kind,
    named,
    due: total,
    unit,
    date,
    accounts,
    typed: rate === null ? undefined : { unit: rated, rate },
  };
  const sum = useSettle(bill, answers, false);
  const problemOf = useSettleProblem();
  const lateDue = due < date;

  const valid = (): boolean => {
    setTried(true);
    setFormError(null);
    setLineError(null);
    if (!lines.length) {
      setLineError(t("core.classic.invoice.need_line"));
      searchRef.current?.focus();
      return false;
    }
    const blank = firstBlank(rows);
    if (blank) {
      setLineError(t("core.classic.invoice.line_blank", { field: t(blank.label) }));
      document.getElementById(fieldId(formId, blank.key, blank.field))?.focus();
      return false;
    }
    if (rows.some((r) => r.discount === null || r.sum.net < 0n)) {
      setLineError(t("core.shop.discount_bad"));
      return false;
    }
    return !!date && !!due && !lateDue;
  };

  const draftOf = (post: boolean, dueDate: string, payments: InvoiceTender[]): InvoiceDraft => ({
    kind,
    party_id: partyId,
    ...(named ? {} : { walk_in: true }),
    date: isoDate(date),
    due_date: isoDate(dueDate < date ? date : dueDate),
    notes: notes.trim(),
    post,
    ...(oneTax && Number(taxOf(lines[0] as ShopLine)) === 0 ? { tax_exempt: true } : {}),
    ...(unit !== home
      ? {
          doc_unit: unit,
          owed_in_doc: true,
          rate: rateOf(unit) || undefined,
          ...(rate !== null ? { rate_source: "manual" } : {}),
        }
      : {}),
    ...(old
      ? {
          replaces: old.id,
          ...(old.warehouse_id ? { warehouse_id: old.warehouse_id } : {}),
          ...(old.delivery_pending ? { delivery_pending: true } : {}),
          ...(whole > 0n ? { discount_minor: intStr(String(whole)) } : {}),
          ...(old.extra && kind === "purchase"
            ? {
                extra_minor: old.extra.account_id
                  ? old.extra.base_minor
                  : (old.extra.doc_minor ?? old.extra.base_minor),
                ...(old.extra.account_id ? { extra_account_id: old.extra.account_id } : {}),
              }
            : {}),
        }
      : {}),
    ...(payments.length ? { payments } : {}),
    lines: rows.map(({ l, price, discount }) => ({
      item_id: l.item,
      description: l.words.trim(),
      qty: decStr(parseUserDecimal(l.qty) ?? "0"),
      unit_price_minor: intStr(String(price ?? 0n)),
      discount_minor: intStr(String(discount ?? 0n)),
      ...(l.pack ? { pack: true } : {}),
      ...(l.item && l.warehouse ? { warehouse_id: l.warehouse } : {}),
      tax_rate: decStr(taxOf(l)),
      ...(l.seller ? { seller_id: l.seller } : {}),
    })),
  });

  const send = (input: InvoiceDraft, done: (id: string) => void, fail: (text: string) => void) => {
    if (save.isPending) return;
    save.mutate(input, {
      onSuccess: (r) => done(r.id),
      onError: (e) => {
        if (isOverLimit(e))
          setOverLimit({
            message: errorText(e),
            confirm: () => send({ ...input, over_limit_ok: true }, done, fail),
          });
        else fail(errorText(e));
      },
    });
  };

  const saveNew = (post: boolean) => {
    setAsked(true);
    if (post && problemOf(bill, answers, sum)) return;
    const owes = answers.choice === "part" || answers.choice === "debt";
    const dueDate = post && owes ? answers.restDue || due : due;
    const left = sum.left > 0n && answers.choice !== "full";
    const state: InvoiceState = !post
      ? "draft"
      : !left
        ? "paid"
        : answers.choice === "part"
          ? "partial"
          : dueDate < today
            ? "overdue"
            : "sent";
    send(
      draftOf(post, dueDate, post && answers.choice !== "debt" ? sum.payments() : []),
      (id) => {
        toast.add({ title: t("core.classic.invoice.saved", { state: t(stateKey(state)) }), type: "success" });
        void navigate({ to: `${baseOf(kind)}/${id}` });
      },
      setPayError,
    );
  };

  const saveEdit = (inv: Invoice) => {
    const done = (id: string) => {
      toast.add({ title: t("core.classic.invoice.updated"), type: "success" });
      void navigate({ to: `${baseOf(kind)}/${id}` });
    };
    if (status === "cancelled") {
      if (cancel.isPending) return;
      cancel.mutate(
        { id: inv.id, keep_payments: true, reason: t("core.classic.money.void_reason") },
        { onSuccess: () => done(inv.id), onError: (e) => setFormError(errorText(e)) },
      );
      return;
    }
    if (!valid()) return;
    const { paid } = balanceOf(inv);
    const post = status !== "draft";
    if (paid.minor !== "0" && (kind !== start || unit !== (inv.owed_unit || home)))
      return setFormError(t("core.classic.invoice.paid_locked"));
    if (post && !named && total > BigInt(paid.minor)) return setFormError(t("core.classic.invoice.debt_needs_party"));
    send(draftOf(post, due, []), done, setFormError);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (old) return saveEdit(old);
    if (!valid()) return;
    // the answers stay when the dialog is opened again; only untouched dates follow the form
    setAnswers((a) => (a.choice ? a : noAnswers(date, due)));
    setAsked(false);
    setPayError(null);
    setSettling(true);
  };

  const statuses = [
    ...new Set<InvoiceState>([
      was ?? "draft",
      ...(was === "draft" || was === "overdue" ? ["sent" as const] : []),
      "cancelled",
    ]),
  ];
  const back = old ? `${baseOf(old.kind)}/${old.id}` : "/sales";

  return (
    <Screen
      title={t(old ? "core.classic.invoice.edit_title" : "core.classic.invoice.empty_new")}
      description={<CompanyLine />}
      testId="classic-invoice-form"
    >
      <form
        onSubmit={submit}
        onKeyDown={walkFormEnter}
        noValidate
        className="flex flex-col gap-4 rounded-xl border bg-card p-4 md:p-6"
      >
        <div className="grid items-start gap-4 md:grid-cols-12">
          <div className="md:col-span-6">
            <AutoField
              label={t("core.classic.invoice.number")}
              value={kind === start ? (old?.number ?? next) : next}
              hint={t("core.classic.auto_hint")}
            />
          </div>
          <div className="flex flex-col gap-2 md:col-span-6">
            <SelectField
              label={t("core.classic.customer")}
              value={partyId}
              onChange={setPartyId}
              placeholder={t("core.classic.invoice.pick_customer")}
              options={[
                { value: "", label: t("core.classic.invoice.pick_customer") },
                ...parties
                  .filter((p) => p.active || p.id === partyId)
                  .map((p) => ({ value: p.id, label: p.name, search: `${p.code} ${p.phone}` })),
              ]}
              searchable
              testId="invoice-customer"
            />
            {old ? null : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => setQuickParty(true)}
                data-testid="invoice-quick-party"
              >
                {t("core.classic.invoice.quick_customer")}
              </Button>
            )}
          </div>
        </div>
        <div className="grid items-start gap-4 md:grid-cols-3">
          <SelectField
            label={t("core.classic.kind")}
            value={kind}
            onChange={(v) => setKind(v === "purchase" ? "purchase" : "sale")}
            options={[
              { value: "sale", label: t("core.classic.invoice.sale") },
              { value: "purchase", label: t("core.classic.invoice.purchase") },
            ]}
            required
            testId="invoice-kind"
          />
          {old ? (
            <SelectField
              label={t("core.classic.status")}
              value={status}
              onChange={(v) => setStatus(statuses.find((s) => s === v) ?? status)}
              options={statuses.map((s) => ({ value: s, label: t(stateKey(s)) }))}
              required
              testId="invoice-status"
            />
          ) : null}
          <SelectField
            label={t("core.classic.currency")}
            value={unit}
            onChange={(v) => {
              setUnit(v);
              setRate(null);
            }}
            options={desk.units.map((u) => ({ value: u, label: name(u) }))}
            required
            testId="invoice-currency"
          />
          {rated ? (
            <TextField
              label={t("core.classic.money.rate", { unit: name(rated), base: name(home) })}
              value={rate ?? toUserDecimal(dayRate(rated))}
              onChange={setRate}
              inputMode="decimal"
              noExample
              testId="invoice-rate"
            />
          ) : null}
          <TextField
            type="date"
            label={t("core.classic.invoice.issue_date")}
            value={date}
            onChange={setDate}
            required
            noExample
            error={tried && !date ? t("core.validation.required") : null}
          />
          <TextField
            type="date"
            label={t("core.classic.invoice.due_date")}
            value={due}
            onChange={setDue}
            required
            noExample
            error={
              !tried
                ? null
                : !due
                  ? t("core.validation.required")
                  : lateDue
                    ? t("core.classic.invoice.due_before")
                    : null
            }
          />
          {oneTax ? (
            <TextField
              label={t("core.classic.invoice.tax")}
              value={tax}
              onChange={setTax}
              inputMode="decimal"
              hint={t("core.classic.invoice.tax_hint")}
              noExample
            />
          ) : null}
        </div>
        <InvoiceLines
          form={formId}
          desk={lineDesk}
          lines={lines}
          rows={rows}
          rowTotal={rowTotal}
          total={total}
          onLines={(l) => {
            setLines(l);
            setLineError(null);
          }}
          searchRef={searchRef}
          error={lineError}
          tried={tried}
        />
        <NotesField label={t("core.classic.note")} value={notes} onChange={setNotes} />
        {formError ? (
          <p role="alert" className="text-small text-destructive" data-testid="form-error">
            {formError}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button type="submit" disabled={save.isPending || cancel.isPending} data-testid="form-save">
            {t(old ? "core.classic.save_changes" : "core.classic.invoice.save")}
          </Button>
          <LinkButton to={back}>{t("core.common.cancel")}</LinkButton>
        </div>
      </form>
      <QuickPartyDialog open={quickParty} onOpenChange={setQuickParty} onCreated={(p) => setPartyId(p.id)} />
      {settling ? (
        <SettleDialog
          mode="new"
          bill={bill}
          answers={answers}
          onChange={(a) => {
            setAnswers(a);
            setAsked(false);
            setPayError(null);
          }}
          sum={sum}
          error={payError ?? (asked ? problemOf(bill, answers, sum) : null)}
          pending={save.isPending}
          onSave={() => saveNew(true)}
          onDraft={() => saveNew(false)}
          onClose={() => setSettling(false)}
        />
      ) : null}
      <OverLimit ask={overLimit} pending={save.isPending} onClose={() => setOverLimit(null)} />
    </Screen>
  );
}

/** The customer's credit limit would be passed: the owner may still say yes. */
export function OverLimit({
  ask,
  pending,
  onClose,
}: {
  ask: { message: string; confirm: () => void } | null;
  pending: boolean;
  onClose: () => void;
}) {
  const t = useT();
  if (!ask) return null;
  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t("core.credit.over_title")}
      description={ask.message}
      submitLabel={t("core.credit.post_anyway")}
      pending={pending}
      onSubmit={() => {
        onClose();
        ask.confirm();
      }}
      testId="over-limit-dialog"
    >
      {null}
    </FormDialog>
  );
}
