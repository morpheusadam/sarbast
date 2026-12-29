import type { ExpenseKind, IsoDate, MoneyAccount } from "@sarbast/client-core";
import { decIsZero, isoDate } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, FormField, useToast } from "@sarbast/ui-kit";
import { useId, useState } from "react";

import { useCoreMutation, useCoreQuery, useErrorText, workingDate } from "../lib";
import { PartyField } from "../party-field";
import { DateBox, Panel, SelectField, TextField, toMinor } from "../ui";
import { minorToText } from "../voice/parse";

export type MoneyKind = "receipt" | "payment" | "expense" | "transfer";

/** What was read out of a sentence, a bank message or a slip; every field can still be changed. */
export interface MoneyDraft {
  kind: MoneyKind;
  amountMinor?: string;
  date?: string;
  partyId?: string;
  accountId?: string;
  toAccountId?: string;
  method?: "cash" | "card" | "bank";
  reference?: string;
  /** The paper named nobody, so a single invoice of this amount may say who it is. */
  mayGuess?: boolean;
  reason?: string;
}

const KINDS: readonly MoneyKind[] = ["receipt", "payment", "expense", "transfer"];

/** The account that fits how it was paid: a bank for card and transfer, else the till. */
function likely(accounts: readonly MoneyAccount[], method: MoneyDraft["method"]): string {
  const kind = method && method !== "cash" ? "bank" : "cash";
  return (accounts.find((a) => a.kind === kind) ?? accounts[0])?.id ?? "";
}

/** A receipt, payment, expense or transfer, ready to record with one button. */
export function MoneyCard({ draft, onDone }: { draft: MoneyDraft; onDone: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const ids = useId();
  const unit = baseUnit();

  const accounts = useCoreQuery("core.money.accounts", {});
  // The amount is typed in home money, and money is booked in its account's own currency.
  const list = (accounts.data ?? []).filter((a) => a.balance.unit === unit);
  const [kind, setKind] = useState<MoneyKind>(draft.kind);
  const [amount, setAmount] = useState(draft.amountMinor ? minorToText(draft.amountMinor, unit) : "");
  const [date, setDate] = useState(draft.date ?? workingDate());
  const [party, setParty] = useState(draft.partyId ?? "");
  const [picked, setAccount] = useState(draft.accountId ?? "");
  const [pickedTo, setTo] = useState(draft.toAccountId ?? "");
  const [reference, setReference] = useState(draft.reference ?? "");
  const [reason, setReason] = useState(draft.reason ?? "");
  const [linked, setLinked] = useState(true);
  const [chosen, setChosen] = useState("");
  const account = list.some((a) => a.id === picked) ? picked : likely(list, draft.method);
  const to = list.some((a) => a.id === pickedTo) ? pickedTo : (list.find((a) => a.id !== account)?.id ?? "");

  const person = kind === "receipt" || kind === "payment";
  const minor = toMinor(amount, unit);
  const amountOk = minor !== null && !minor.startsWith("-") && !decIsZero(minor);

  // An open invoice whose rest is exactly this amount: theirs when a person is known, anyone's else.
  const open = useCoreQuery(
    "core.invoice.page",
    {
      kind: kind === "payment" ? "purchase" : "sale",
      status: "posted",
      pay: "open",
      ...(party ? { party_id: party } : {}),
      limit: 200,
    },
    person && amountOk,
  );
  const fitting =
    person && amountOk
      ? (open.data?.rows.filter(
          (r) => r.total.unit === unit && String(BigInt(r.total.minor) - BigInt(r.paid.minor)) === minor,
        ) ?? [])
      : [];
  // Money is only put on somebody by itself when there is one possible invoice and the paper named nobody.
  const sure = !!draft.mayGuess && fitting.length === 1 && (open.data?.rows.length ?? 0) < 200;
  const match = party || sure ? (fitting.find((r) => r.id === chosen) ?? fitting[0]) : undefined;
  const payer = party || (linked ? (match?.party_id ?? "") : "");
  const invoice = linked && match && match.party_id === payer ? match.id : null;

  const money = useCoreMutation("core.money.save");
  const expense = useCoreMutation("core.expense.save");
  const transfer = useCoreMutation("core.transfer.save");
  const busy = money.isPending || expense.isPending || transfer.isPending;
  const error = money.error ?? expense.error ?? transfer.error;

  const ready =
    amountOk && !!account && (person ? !!payer : kind === "expense" ? !!reason.trim() : !!to && to !== account);

  const done = () => {
    toast.add({ title: t("core.smart.recorded"), type: "success" });
    onDone();
  };
  const record = () => {
    if (!ready || minor === null) return;
    const on: IsoDate = isoDate(date);
    if (kind === "expense") {
      const spent: ExpenseKind = "expense";
      expense.mutate(
        { kind: spent, reason: reason.trim(), account_id: account, amount_minor: minor, date: on },
        { onSuccess: done },
      );
    } else if (kind === "transfer") {
      transfer.mutate(
        { from_id: account, to_id: to, amount_minor: minor, date: on, memo: reason },
        { onSuccess: done },
      );
    } else {
      const bank = list.find((a) => a.id === account)?.kind === "bank";
      money.mutate(
        {
          kind,
          party_id: payer,
          account_id: account,
          date: on,
          amount_minor: minor,
          method: !bank ? "cash" : draft.method === "card" ? "card" : "transfer",
          reference: reference.trim(),
          invoice_id: invoice,
        },
        { onSuccess: done },
      );
    }
  };

  const accountOptions = list.map((a) => ({ value: a.id, label: a.name }));

  return (
    <Panel title={t(`core.smart.kind.${kind}`)}>
      <form
        className="flex flex-col gap-3"
        data-testid="smart-money"
        onSubmit={(e) => {
          e.preventDefault();
          record();
        }}
      >
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("core.smart.what")}>
          {KINDS.map((k) => (
            <Button
              key={k}
              type="button"
              size="sm"
              variant={k === kind ? "default" : "outline"}
              aria-pressed={k === kind}
              onClick={() => setKind(k)}
              data-testid={`smart-kind-${k}`}
              className="max-md:min-h-11"
            >
              {t(`core.smart.kind.${k}`)}
            </Button>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <TextField
            label={`${t("core.smart.amount")} (${fmt.currency(unit)})`}
            value={amount}
            onChange={setAmount}
            inputMode="decimal"
            dir="ltr"
            fieldUnit={unit === "IRT" ? "toman" : unit === "IRR" ? "rial" : undefined}
            testId="smart-amount"
            required
          />
          <label className="flex flex-col gap-1 text-small">
            {t("core.smart.date")}
            <DateBox value={date} onChange={setDate} />
          </label>
          {person ? (
            <FormField label={t("core.money.party")} htmlFor={`${ids}-party`} required>
              <PartyField id={`${ids}-party`} label={t("core.money.party")} value={payer} onSelect={setParty} />
            </FormField>
          ) : null}
          {kind === "expense" ? (
            <TextField
              label={t("core.smart.reason")}
              value={reason}
              onChange={setReason}
              testId="smart-reason"
              required
            />
          ) : null}
          <SelectField
            label={t(kind === "transfer" ? "core.smart.from_account" : "core.smart.account")}
            value={account}
            onChange={setAccount}
            options={accountOptions}
            testId="smart-account"
          />
          {kind === "transfer" ? (
            <SelectField
              label={t("core.smart.to_account")}
              value={to}
              onChange={setTo}
              options={accountOptions}
              testId="smart-to-account"
            />
          ) : null}
          {person ? (
            <TextField
              label={t("core.smart.reference")}
              value={reference}
              onChange={setReference}
              dir="ltr"
              testId="smart-reference"
            />
          ) : null}
        </div>
        {match ? (
          <label
            className="flex min-h-11 items-center gap-2 rounded-lg border p-3 text-small"
            data-testid="smart-match"
          >
            <input type="checkbox" className="size-4" checked={linked} onChange={(e) => setLinked(e.target.checked)} />
            <span>{t("core.smart.matches", { number: match.number, name: match.party_name })}</span>
          </label>
        ) : null}
        {!match && fitting.length ? (
          <div className="flex flex-col gap-2 rounded-lg border p-3 text-small" data-testid="smart-candidates">
            <p>{t("core.smart.pick_invoice")}</p>
            {fitting.slice(0, 6).map((r) => (
              <Button
                key={r.id}
                type="button"
                variant="outline"
                size="sm"
                className="justify-start max-md:min-h-11"
                onClick={() => {
                  setParty(r.party_id);
                  setChosen(r.id);
                  setLinked(true);
                }}
              >
                {t("core.smart.candidate", { number: r.number, name: r.party_name })}
              </Button>
            ))}
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-small text-destructive">
            {errorText(error)}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            {t("core.smart.discard")}
          </Button>
          <Button type="submit" disabled={!ready || busy} data-testid="smart-record" className="max-md:min-h-11">
            {t("core.smart.record")}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
