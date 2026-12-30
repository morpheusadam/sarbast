import { type IntStr, intStr, isoDate, type PayMethod, type ShopPaymentDoc } from "@sarbast/client-core";
import { baseUnit, useT } from "@sarbast/i18n";
import { QueryState, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { DateBox, plainAmount, SelectField, TextField } from "../ui";
import { AutoField, FormPage, Missing, useKept } from "./kit";
import { MoneyFields, moneyProblems, newDraft, NotesField, useAllRows, useMoneyDraft } from "./money-common";

const METHODS: readonly PayMethod[] = ["cash", "card", "transfer", "cheque", "other"];

/** An invoice a receipt or payment can settle, with what is still open on it. */
interface Due {
  id: string;
  number: string;
  party_id?: string;
  party_name?: string;
  unit: string;
  open: bigint;
}

function useOpenInvoices(kind: "sale" | "purchase") {
  const all = useAllRows("core.invoice.page", { kind, pay: "open" });
  const rows = all.data?.map(
    (i): Due => ({
      id: i.id,
      number: i.number,
      party_id: i.party_id,
      party_name: i.party_name,
      unit: i.total.unit,
      open: BigInt(i.total.minor) - BigInt(i.paid.minor),
    }),
  );
  return { rows, error: all.error };
}

interface Preset {
  type?: string;
  invoice?: string;
  party?: string;
  slip_amount?: string;
  slip_date?: string;
  slip_ref?: string;
}

export function ClassicPaymentNew() {
  const preset = useSearch({ strict: false }) as Preset;
  return <Loaded preset={preset} />;
}

export function ClassicPaymentEdit() {
  const { id } = useParams({ strict: false }) as { id?: string };
  const all = useAllRows("core.money.page", {});
  const old = useKept(
    id,
    all.data?.find((p) => p.id === id),
  );
  return old ? <Loaded key={old.id} old={old} preset={{}} /> : <Missing query={all} back="/money" />;
}

/** The form starts from what the invoices say, so it waits for them. */
function Loaded(props: { old?: ShopPaymentDoc; preset: Preset }) {
  const errorText = useErrorText();
  const sales = useOpenInvoices("sale");
  const purchases = useOpenInvoices("purchase");
  const error = sales.error ?? purchases.error;
  if (!sales.rows || !purchases.rows)
    return (
      <QueryState pending={!error} error={error ? errorText(error) : null}>
        {null}
      </QueryState>
    );
  return <PaymentForm {...props} sales={sales.rows} purchases={purchases.rows} />;
}

function PaymentForm({
  old,
  preset,
  sales,
  purchases,
}: {
  old?: ShopPaymentDoc;
  preset: Preset;
  sales: Due[];
  purchases: Due[];
}) {
  const t = useT();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const record = useCoreMutation("core.money.record");
  const accounts = (useCoreQuery("core.money.accounts", { all: true }).data ?? []).filter(
    (a) => a.active !== false || a.id === old?.account_id,
  );
  const parties = useCoreQuery("core.party.list", { kind: "all" }, !!preset.party).data;

  // the invoices the corrected document had paid are open again once it is taken back
  const kept: Due[] = (old?.settles ?? []).map((i) => ({
    id: i.id,
    number: i.number,
    unit: i.open.unit,
    open: BigInt(i.open.minor),
    party_id: old?.party_id ?? undefined,
    party_name: old?.party_name,
  }));
  const first = kept[0]?.id ?? old?.invoice_id ?? preset.invoice ?? "";
  const [kind, setKind] = useState<"receipt" | "payment">(() => {
    if (old) return old.kind === "payment" ? "payment" : "receipt";
    if (preset.type === "payment" || preset.type === "receipt") return preset.type;
    return purchases.some((i) => i.id === preset.invoice) ? "payment" : "receipt";
  });
  const next = useCoreQuery("core.shop.next_number", { kind }, !old);
  const options = [
    ...(kind === "receipt" ? sales : purchases).filter((i) => !kept.some((k) => k.id === i.id)),
    ...(old && kind === old.kind ? kept : []),
  ];
  const [invoice, setInvoice] = useState(first);
  const picked = options.find((i) => i.id === invoice);
  // one amount over several invoices stays over all of them until another one is chosen
  const several = !!picked && invoice === first && kept.length > 1;
  const due = several ? kept.reduce((sum, i) => sum + i.open, 0n) : picked?.open;

  const [draft, setDraft] = useState(() => {
    if (old) {
      const amount = old.batch_amount ?? old.amount;
      return {
        unit: amount.unit,
        account: old.account_id,
        amount: plainAmount(amount),
        rate: old.rate ?? old.settle_rate ?? null,
      };
    }
    const unit = options.find((i) => i.id === first)?.unit ?? baseUnit();
    const slip = preset.slip_amount && unit === baseUnit() ? String(preset.slip_amount) : "";
    return { ...newDraft(unit), amount: slip ? plainAmount({ unit, minor: slip }) : "" };
  });
  const [date, setDate] = useState<string>(old?.date ?? preset.slip_date ?? workingDate());
  const [method, setMethod] = useState<PayMethod>(old?.method ?? "cash");
  const [chequeDue, setChequeDue] = useState<string>(old?.cheque_due ?? "");
  const [reference, setReference] = useState(old?.reference ?? String(preset.slip_ref ?? ""));
  const [notes, setNotes] = useState(old?.memo ?? "");
  const [tried, setTried] = useState(false);
  const calc = useMoneyDraft(draft, accounts, picked?.unit);

  const limit = picked && due !== undefined ? calc.convert(due, picked.unit, draft.unit) : null;
  const over = limit !== null && calc.minor !== null && BigInt(calc.minor) > limit;
  const problems = moneyProblems(draft, calc);
  const shownError = {
    account: tried && problems.account ? t(problems.account) : null,
    amount: over
      ? t("core.classic.money.over", { amount: money.full({ unit: draft.unit, minor: intStr(String(limit)) }) })
      : tried && problems.amount
        ? t(problems.amount)
        : null,
    rate: tried && problems.rate ? t(problems.rate) : null,
  };
  const linked = preset.party && !picked ? parties?.find((p) => p.id === preset.party) : undefined;

  const submit = () => {
    setTried(true);
    if (Object.keys(problems).length || over || !calc.account || !calc.minor || record.isPending) return;
    const base = baseUnit();
    const party = picked?.party_id ?? preset.party ?? old?.party_id;
    record.mutate(
      {
        kind,
        ...(party ? { party_id: party } : {}),
        account_id: calc.account.id,
        date: isoDate(date),
        amount_minor: calc.minor as IntStr,
        method,
        reference: reference.trim(),
        memo: notes.trim(),
        invoice_id: null,
        invoice_ids: several ? kept.map((i) => i.id) : picked ? [picked.id] : [],
        ...(draft.unit !== base ? { rate: calc.rateOf(draft.unit), rate_source: "manual" } : {}),
        ...(picked && picked.unit !== base && picked.unit !== draft.unit
          ? { settle_rate: calc.rateOf(picked.unit) }
          : {}),
        ...(method === "cheque" && chequeDue
          ? { cheque_due_date: isoDate(chequeDue), value_date: isoDate(chequeDue) }
          : {}),
        ...(old ? { replaces: old.id } : {}),
      },
      {
        onSuccess: (done) => {
          toast.add({ title: t(old ? "core.classic.money.updated" : "core.classic.money.created"), type: "success" });
          void navigate({ to: `/money/${done.id}` });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormPage
      title={t(old ? "core.classic.money.edit_title" : "core.classic.money.new_title")}
      submitLabel={t(old ? "core.classic.money.update" : "core.classic.money.submit")}
      cancelTo={old ? `/money/${old.id}` : "/money"}
      pending={record.isPending}
      onSubmit={submit}
      testId="payment-form"
    >
      <AutoField
        label={t("core.classic.money.number")}
        value={old?.number ?? next.data?.number}
        hint={t("core.classic.auto_hint")}
      />
      <SelectField
        label={t("core.classic.kind")}
        value={kind}
        onChange={(v) => {
          setKind(v as "receipt" | "payment");
          setInvoice("");
        }}
        options={[
          { value: "receipt", label: t("core.classic.money.receipt") },
          { value: "payment", label: t("core.classic.money.payment") },
        ]}
        required
        testId="payment-kind"
      />
      <SelectField
        label={t("core.classic.money.invoice_optional")}
        value={invoice}
        onChange={(id) => {
          setInvoice(id);
          const unit = options.find((i) => i.id === id)?.unit;
          if (unit && unit !== draft.unit) setDraft({ ...draft, unit, account: "" });
        }}
        placeholder={t("core.classic.money.choose_invoice")}
        options={options.map((i) => ({
          value: i.id,
          label: t("core.classic.money.invoice_option", {
            number: i.number,
            party: i.party_name || "—",
            amount: money.full({ unit: i.unit, minor: intStr(String(i.open)) }),
          }),
        }))}
        testId="payment-invoice"
      />
      {linked ? <AutoField label={t("core.classic.money.party")} value={linked.name} /> : null}
      <MoneyFields
        draft={draft}
        onChange={setDraft}
        accounts={accounts}
        dueUnit={picked?.unit}
        due={due}
        errors={shownError}
      />
      <label className="flex flex-col gap-1.5 text-small font-medium">
        {t("core.classic.money.date")}
        <DateBox value={date} onChange={setDate} />
      </label>
      <SelectField
        label={t("core.classic.method")}
        value={method}
        onChange={(v) => setMethod(v as PayMethod)}
        options={METHODS.map((m) => ({ value: m, label: t(`core.classic.money.${m}`) }))}
        required
        testId="payment-method"
      />
      {method === "cheque" ? (
        <label className="flex flex-col gap-1.5 text-small font-medium">
          {t("core.classic.money.check_due")}
          <DateBox value={chequeDue} onChange={setChequeDue} />
        </label>
      ) : null}
      <TextField
        label={t("core.classic.money.reference_full")}
        value={reference}
        onChange={setReference}
        noExample
        history={false}
        testId="payment-reference"
      />
      <NotesField label={t("core.classic.note")} value={notes} onChange={setNotes} />
    </FormPage>
  );
}
