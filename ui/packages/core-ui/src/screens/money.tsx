import { intStr, isoDate, type PayMethod, type PaymentDoc } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDownLeft, ArrowUpRight, Building2, Wallet } from "lucide-react";
import { useState } from "react";
import { docStatusTone, todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney } from "../lib";
import { amountError, FormDialog, Screen, SelectField, TextField, toMinor, usePartyOptions } from "../ui";

const METHODS: readonly PayMethod[] = ["cash", "card", "transfer", "cheque"];

interface Prefill {
  kind: "receipt" | "payment";
  party?: string;
  invoice?: string;
  amount?: string;
}

/** Receive from a customer or pay a supplier; validates before calling the server. */
function PaymentDialog({ prefill, onClose }: { prefill: Prefill; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.money.accounts", {});
  const partyOptions = usePartyOptions(prefill.kind === "receipt" ? "customer" : "supplier");
  const save = useCoreMutation("core.money.save");
  const server = useFieldErrors(save.error);
  const [party, setParty] = useState(prefill.party ?? "");
  const [picked, setAccount] = useState("");
  const [date, setDate] = useState<string>(todayIso());
  const [amount, setAmount] = useState(prefill.amount ?? "");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [reference, setReference] = useState("");
  const [tried, setTried] = useState(false);

  const account = picked || (accounts.data?.[0]?.id ?? "");

  const amountKey = amountError(amount, "IQD");
  const errors = {
    party: (tried && !party ? t("core.error.party.required") : null) ?? server.party_id ?? null,
    account: (tried && !account ? t("core.error.money.account_required") : null) ?? server.account_id ?? null,
    amount: (tried && amountKey ? t(amountKey) : null) ?? server.amount ?? null,
  };

  const submit = () => {
    setTried(true);
    if (!party || !account || amountKey) return;
    save.mutate(
      {
        kind: prefill.kind,
        party_id: party,
        account_id: account,
        date: isoDate(date),
        amount_minor: toMinor(amount, "IQD") ?? intStr("0"),
        method,
        reference,
        invoice_id: prefill.invoice ?? null,
      },
      {
        onSuccess: (done) => {
          toast.add({ title: t("core.money.saved_toast", { number: done.number }), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t(prefill.kind === "receipt" ? "core.money.new_receipt" : "core.money.new_payment")}
      description={t(prefill.kind === "receipt" ? "core.money.receipt_hint" : "core.money.payment_hint")}
      submitLabel={t("core.common.save")}
      pending={save.isPending}
      onSubmit={submit}
      testId="payment-dialog"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <SelectField
          className="md:col-span-2"
          label={t(prefill.kind === "receipt" ? "core.invoice.customer" : "core.invoice.supplier")}
          value={party}
          onChange={setParty}
          options={partyOptions}
          placeholder={t("core.common.choose")}
          required
          error={errors.party}
          testId="payment-party"
        />
        <TextField
          label={t("core.money.amount")}
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          dir="ltr"
          required
          error={errors.amount}
          testId="payment-amount"
        />
        <TextField label={t("core.invoice.date")} type="date" value={date} onChange={setDate} required />
        <SelectField
          label={t("core.money.account")}
          value={account}
          onChange={setAccount}
          options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
          required
          error={errors.account}
        />
        <SelectField
          label={t("core.money.method")}
          value={method}
          onChange={(v) => setMethod(v as PayMethod)}
          options={METHODS.map((m) => ({ value: m, label: t(`core.method.${m}`) }))}
        />
        <TextField
          className="md:col-span-2"
          label={t("core.money.reference")}
          value={reference}
          onChange={setReference}
        />
      </div>
    </FormDialog>
  );
}

/** Cash and bank: balances, every receipt/payment/transfer, and new money in or out. */
export function MoneyScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Partial<Record<"new" | "party" | "invoice" | "amount", string>>;
  const accounts = useCoreQuery("core.money.accounts", {});
  const list = useCoreQuery("core.money.list", {});
  const [picked, setDialog] = useState<Prefill | null>(null);
  const fromSearch: Prefill | null =
    search.new === "receipt" || search.new === "payment"
      ? { kind: search.new, party: search.party, invoice: search.invoice, amount: search.amount }
      : null;
  const dialog = picked ?? fromSearch;

  const close = () => {
    setDialog(null);
    if (search.new) navigate({ to: "/money", search: {}, replace: true });
  };

  const columns: DataColumn<PaymentDoc>[] = [
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => (
        <bdi dir="ltr" className="font-medium">
          {r.number}
        </bdi>
      ),
      sortValue: (r) => r.number,
    },
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "kind",
      header: t("core.money.kind"),
      cell: (r) => (
        <StatusChip tone={r.kind === "receipt" ? "profit" : r.kind === "payment" ? "loss" : "info"}>
          {t(`core.doc_type.${r.kind}`)}
        </StatusChip>
      ),
      sortValue: (r) => r.kind,
    },
    {
      id: "party",
      header: t("core.money.party"),
      cell: (r) => r.party_name || t("core.common.none"),
      sortValue: (r) => r.party_name,
    },
    {
      id: "account",
      header: t("core.money.account"),
      cell: (r) => r.account_name,
      sortValue: (r) => r.account_name,
      hideable: true,
    },
    {
      id: "method",
      header: t("core.money.method"),
      cell: (r) => t(`core.method.${r.method}`),
      sortValue: (r) => r.method,
      hideable: true,
    },
    {
      id: "reference",
      header: t("core.money.reference"),
      cell: (r) => <bdi dir="auto">{r.reference}</bdi>,
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "amount",
      header: t("core.money.amount"),
      align: "end",
      cell: (r) => (
        <Amount
          value={money.amount(r.amount)}
          tone={r.kind === "receipt" ? "profit" : r.kind === "payment" ? "loss" : "neutral"}
          className="font-medium"
        />
      ),
      sortValue: (r) => money.key(r.amount),
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>,
      hideable: true,
    },
  ];

  return (
    <Screen
      title={t("core.money.title")}
      description={t("core.money.description")}
      actions={
        <>
          <Button onClick={() => setDialog({ kind: "receipt" })} data-testid="money-receive">
            <ArrowDownLeft aria-hidden />
            {t("core.action.receive")}
          </Button>
          <Button variant="outline" onClick={() => setDialog({ kind: "payment" })} data-testid="money-pay">
            <ArrowUpRight aria-hidden />
            {t("core.action.pay")}
          </Button>
        </>
      }
    >
      <QueryState
        pending={accounts.isPending}
        error={accounts.error ? errorText(accounts.error) : null}
        onRetry={() => accounts.refetch()}
        rows={2}
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="money-accounts">
          {(accounts.data ?? []).map((a) => {
            const Icon = a.kind === "cash" ? Wallet : Building2;
            return (
              <div key={a.id} className="flex flex-col gap-2 rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-small text-muted-foreground">{a.name}</span>
                  <Icon aria-hidden className="size-4 text-muted-foreground" />
                </div>
                <Amount
                  value={money.amount(a.balance)}
                  unit={fmt.currency(a.balance.unit)}
                  className="text-h3 font-bold"
                />
                {a.account_no ? (
                  <span className="text-caption text-muted-foreground">
                    <bdi dir="ltr">{a.account_no}</bdi>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </QueryState>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={8}
      >
        <DataTable
          testId="money-table"
          caption={t("core.money.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.party_name} ${r.reference}`}
          filters={[
            {
              id: "kind",
              label: t("core.money.kind"),
              value: (r) => r.kind,
              options: (["receipt", "payment", "transfer"] as const).map((k) => ({
                value: k,
                label: t(`core.doc_type.${k}`),
              })),
            },
            {
              id: "method",
              label: t("core.money.method"),
              value: (r) => r.method,
              options: METHODS.map((m) => ({ value: m, label: t(`core.method.${m}`) })),
            },
            {
              id: "account",
              label: t("core.money.account"),
              value: (r) => r.account_id,
              options: (accounts.data ?? []).map((a) => ({ value: a.id, label: a.name })),
            },
          ]}
          initialSort={{ id: "date", desc: true }}
          emptyText={t("core.money.empty")}
        />
      </QueryState>
      {dialog ? (
        <PaymentDialog key={`${dialog.kind}-${dialog.invoice ?? ""}`} prefill={dialog} onClose={close} />
      ) : null}
    </Screen>
  );
}
