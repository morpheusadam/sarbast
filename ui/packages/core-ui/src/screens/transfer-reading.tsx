import { isoDate, type TransferDeposit, type TransferRequest, type TransferShare } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, lastOr, QueryState, StatusChip, useToast, writeLast } from "@sarbast/ui-kit";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { CurrencyChip, useDocCurrencies } from "../fx";
import { FormDialog, Screen, SelectField, TextField, toMinor } from "../ui";

/** The typed amount in the request's unit, or null when it is not above zero. */
function positive(text: string, unit: string) {
  const minor = text.trim() ? toMinor(text, unit) : null;
  return minor !== null && BigInt(minor) > 0n ? minor : null;
}

function SaveError({ error }: { error: unknown }) {
  const errorText = useErrorText();
  return error ? (
    <p role="alert" className="text-small text-destructive">
      {errorText(error)}
    </p>
  ) : null;
}

function NewRequestDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const settings = useCoreQuery("core.settings.get", {});
  const moneyAccounts = useCoreQuery("core.money.accounts", {});
  const docCurrencies = useDocCurrencies(moneyAccounts.data ?? []);
  const [unitPick, setUnitPick] = useState<string | null>(null);
  const save = useCoreMutation("core.transfer_read.create");
  const errors = useFieldErrors(save.error);
  const [partyPick, setPartyPick] = useState<string | null>(null);
  // Smart default: the creditor used last time, while it is still on the list (FLOW-4.4).
  const party =
    partyPick ??
    lastOr(
      "transferread.party",
      (parties.data ?? []).map((p) => p.id),
      "",
    );
  const setParty = setPartyPick;
  const [account, setAccount] = useState("");
  const [bank, setBank] = useState("");
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(workingDate());
  const [tried, setTried] = useState(false);
  // Default = the profile currency; the creditor may ask for another one.
  const unit = unitPick ?? settings.data?.profile.currency ?? baseUnit();
  const minor = positive(amount, unit);
  const required = t("core.validation.required");

  const submit = () => {
    setTried(true);
    if (!party || !account.trim() || minor === null) return;
    writeLast("transferread.party", party);
    save.mutate(
      {
        party_id: party,
        account_ref: account.trim(),
        bank: bank.trim(),
        payee_name: payee.trim(),
        amount_minor: minor,
        unit,
        date: isoDate(date || workingDate()),
      },
      {
        onSuccess: () => {
          toast.add({ title: t("core.transfer_read.created"), type: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.transfer_read.new")}
      description={t("core.transfer_read.new_description")}
      submitLabel={t("core.transfer_read.add")}
      pending={save.isPending}
      onSubmit={submit}
      testId="transfer-new"
    >
      <SelectField
        label={t("core.transfer_read.creditor")}
        value={party}
        onChange={setParty}
        options={(parties.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
        searchable
        placeholder="—"
        error={tried && !party ? required : errors.party_id}
        required
        testId="transfer-creditor"
      />
      <TextField
        label={t("core.transfer_read.account")}
        value={account}
        onChange={setAccount}
        example={t("core.cua.ex.account_no")}
        error={tried && !account.trim() ? required : errors.account_ref}
        required
        testId="transfer-account"
      />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.transfer_read.bank")}
          value={bank}
          onChange={setBank}
          example={t("core.cua.ex.bank")}
        />
        <TextField
          label={t("core.transfer_read.payee")}
          value={payee}
          onChange={setPayee}
          example={t("core.example.person")}
        />
        <TextField
          label={t("core.transfer_read.amount")}
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          error={tried && minor === null ? required : errors.amount}
          required
          testId="transfer-amount"
        />
        <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" error={errors.date} />
      </div>
      <CurrencyChip units={docCurrencies} value={unit} label={t("core.fx.currency")} onChange={setUnitPick} />
      <SaveError error={save.error} />
    </FormDialog>
  );
}

/** Give a debtor part of the request. */
function AssignDialog({ request, onClose }: { request: TransferRequest; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const money = useMoney();
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const save = useCoreMutation("core.transfer_read.assign");
  const errors = useFieldErrors(save.error);
  const [party, setParty] = useState("");
  const [amount, setAmount] = useState("");
  const [tried, setTried] = useState(false);
  const minor = positive(amount, request.amount.unit);
  const required = t("core.validation.required");

  const submit = () => {
    setTried(true);
    if (!party || minor === null) return;
    save.mutate(
      { request_id: request.id, party_id: party, amount_minor: minor, date: workingDate() },
      {
        onSuccess: () => {
          toast.add({ title: t("core.transfer_read.assigned_done"), type: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.transfer_read.assign")}
      description={`${t("core.transfer_read.unassigned")}: ${money.full(request.unassigned)}`}
      submitLabel={t("core.transfer_read.assign")}
      pending={save.isPending}
      onSubmit={submit}
      testId="transfer-assign"
    >
      <SelectField
        label={t("core.transfer_read.debtor")}
        value={party}
        onChange={setParty}
        options={(parties.data ?? [])
          .filter((p) => p.id !== request.party_id)
          .map((p) => ({ value: p.id, label: p.name }))}
        searchable
        placeholder="—"
        error={tried && !party ? required : errors.party_id}
        required
        testId="transfer-debtor"
      />
      <TextField
        label={t("core.transfer_read.amount")}
        value={amount}
        onChange={setAmount}
        inputMode="decimal"
        entry="money"
        example={t("core.cua.ex.amount")}
        error={tried && minor === null ? required : errors.amount}
        required
        testId="transfer-assign-amount"
      />
      <SaveError error={save.error} />
    </FormDialog>
  );
}

/** The debtor says they paid into the account: this is what posts. */
function AnnounceDialog({
  request,
  share,
  onClose,
}: {
  request: TransferRequest;
  share: TransferShare;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const money = useMoney();
  const save = useCoreMutation("core.transfer_read.announce");
  const errors = useFieldErrors(save.error);
  const [amount, setAmount] = useState("");
  const [code, setCode] = useState("");
  const [date, setDate] = useState<string>(workingDate());
  const [tried, setTried] = useState(false);
  // left empty, the whole pending share is announced
  const minor = amount.trim() ? positive(amount, share.pending.unit) : share.pending.minor;
  const required = t("core.validation.required");

  const submit = () => {
    setTried(true);
    if (!code.trim() || minor === null) return;
    save.mutate(
      {
        request_id: request.id,
        party_id: share.party_id,
        amount_minor: minor,
        tracking_code: code.trim(),
        date: isoDate(date || workingDate()),
      },
      {
        onSuccess: () => {
          toast.add({ title: t("core.transfer_read.announced_done"), type: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.transfer_read.announce")}
      description={`${share.party_name} · ${t("core.transfer_read.pending")}: ${money.full(share.pending)}`}
      submitLabel={t("core.transfer_read.announce")}
      pending={save.isPending}
      onSubmit={submit}
      testId="transfer-announce"
    >
      <TextField
        label={t("core.transfer_read.tracking")}
        value={code}
        onChange={setCode}
        example={t("core.cua.ex.tracking")}
        error={tried && !code.trim() ? required : errors.tracking_code}
        required
        testId="transfer-tracking"
      />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.transfer_read.amount")}
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          hint={t("core.transfer_read.amount_hint")}
          error={tried && minor === null ? required : errors.amount}
        />
        <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" error={errors.date} />
      </div>
      <SaveError error={save.error} />
    </FormDialog>
  );
}

/** E20: take back part (or, left empty, all) of what a debtor still has pending. */
function CancelDialog({
  request,
  share,
  onClose,
  onDone,
}: {
  request: TransferRequest;
  share: TransferShare;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const cancel = useCoreMutation("core.transfer_read.cancel");
  const errors = useFieldErrors(cancel.error);
  const [amount, setAmount] = useState("");
  const [tried, setTried] = useState(false);
  const minor = amount.trim() ? positive(amount, share.pending.unit) : null;
  const bad = amount.trim() !== "" && (minor === null || BigInt(minor) > BigInt(share.pending.minor));

  const submit = () => {
    setTried(true);
    if (bad) return;
    cancel.mutate(
      {
        request_id: request.id,
        party_id: share.party_id,
        date: workingDate(),
        ...(minor ? { amount_minor: minor } : {}),
      },
      { onSuccess: onDone },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.transfer_read.cancel")}
      description={`${share.party_name} · ${t("core.transfer_read.pending")}: ${money.full(share.pending)} / ${money.full(share.assigned)}`}
      submitLabel={t("core.transfer_read.cancel")}
      pending={cancel.isPending}
      onSubmit={submit}
      testId="transfer-cancel"
    >
      <TextField
        label={t("core.transfer_read.cancel_amount")}
        value={amount}
        onChange={setAmount}
        inputMode="decimal"
        entry="money"
        example={t("core.cua.ex.amount")}
        hint={t("core.transfer_read.cancel_amount_hint")}
        error={tried && bad ? t("core.transfer_read.cancel_over") : errors.amount}
        testId="transfer-cancel-amount"
      />
      <SaveError error={cancel.error} />
    </FormDialog>
  );
}

/** E23: the bank booked a deposit wrong (payer, amount or tracking code): reverse it and enter it again. */
function CorrectDialog({
  deposit,
  onClose,
  onDone,
}: {
  deposit: TransferDeposit;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const money = useMoney();
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const save = useCoreMutation("core.transfer_read.correct");
  const errors = useFieldErrors(save.error);
  const [party, setParty] = useState("");
  const [amount, setAmount] = useState("");
  const [code, setCode] = useState(deposit.tracking_code);
  const [date, setDate] = useState<string>(deposit.date);
  const [tried, setTried] = useState(false);
  const payer = party || (parties.data ?? []).find((p) => p.name === deposit.party_name)?.id || "";
  const minor = amount.trim() ? positive(amount, deposit.amount.unit) : deposit.amount.minor;
  const required = t("core.validation.required");

  const submit = () => {
    setTried(true);
    if (!payer || !code.trim() || minor === null) return;
    save.mutate(
      {
        id: deposit.id,
        party_id: payer,
        amount_minor: minor,
        tracking_code: code.trim(),
        date: isoDate(date || workingDate()),
      },
      { onSuccess: onDone },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.transfer_read.correct")}
      description={`${t("core.transfer_read.correct_description")} ${deposit.party_name} · ${money.full(deposit.amount)}`}
      submitLabel={t("core.transfer_read.correct")}
      pending={save.isPending}
      onSubmit={submit}
      testId="transfer-correct"
    >
      <SelectField
        label={t("core.transfer_read.debtor")}
        value={payer}
        onChange={setParty}
        options={(parties.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
        searchable
        placeholder="—"
        error={tried && !payer ? required : errors.party_id}
        required
        testId="transfer-correct-payer"
      />
      <TextField
        label={t("core.transfer_read.tracking")}
        value={code}
        onChange={setCode}
        example={t("core.cua.ex.tracking")}
        error={tried && !code.trim() ? required : errors.tracking_code}
        required
      />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.transfer_read.amount")}
          value={amount}
          onChange={setAmount}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          hint={t("core.transfer_read.correct_amount_hint")}
          error={tried && minor === null ? required : errors.amount_minor}
          testId="transfer-correct-amount"
        />
        <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" error={errors.date} />
      </div>
      <SaveError error={save.error} />
    </FormDialog>
  );
}

type Open =
  | { do: "new" }
  | { do: "correct"; deposit: TransferDeposit }
  | { do: "assign"; request: TransferRequest }
  | { do: "announce"; request: TransferRequest; share: TransferShare }
  | { do: "cancel"; request: TransferRequest; share: TransferShare }
  | { do: "void"; id: string; title: "core.transfer_read.withdraw" | "core.transfer_read.void_deposit" };

export function TransferReadingScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.transfer_read.list", {});
  const undo = useCoreMutation("core.transfer_read.void");
  const [open, setOpen] = useState<Open | null>(null);
  const requests = list.data ?? [];
  const close = () => {
    undo.reset();
    setOpen(null);
  };
  const done = () => {
    toast.add({ title: t("core.transfer_read.saved"), type: "success" });
    close();
  };

  return (
    <Screen
      title={t("core.nav.transfer_reading")}
      description={t("core.transfer_read.description")}
      actions={
        <Button onClick={() => setOpen({ do: "new" })} data-testid="transfer-add">
          <Plus aria-hidden />
          {t("core.transfer_read.new")}
        </Button>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
      >
        {requests.length === 0 ? (
          <p className="text-muted-foreground">{t("core.transfer_read.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-4" data-testid="transfer-requests">
            {requests.map((r) => (
              <li key={r.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-h3 font-bold">{r.party_name}</h2>
                  <bdi dir="ltr">{r.account_ref}</bdi>
                  <span>{[r.bank, r.payee_name].filter(Boolean).join(" · ")}</span>
                  <span>{fmt.date(r.date)}</span>
                  <StatusChip tone={r.status === "open" ? "info" : r.status === "void" ? "draft" : "posted"}>
                    {t(`core.transfer_read.status_${r.status}`)}
                  </StatusChip>
                </div>
                <p className="mt-1 flex flex-wrap gap-x-4">
                  <span className="font-bold">{money.full(r.amount)}</span>
                  <span>
                    {t("core.transfer_read.announced")}: {money.full(r.announced)}
                  </span>
                  <span>
                    {t("core.transfer_read.unassigned")}: {money.full(r.unassigned)}
                  </span>
                </p>
                {r.status === "open" ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {BigInt(r.unassigned.minor) > 0n ? (
                      <Button variant="outline" size="sm" onClick={() => setOpen({ do: "assign", request: r })}>
                        {t("core.transfer_read.assign")}
                      </Button>
                    ) : null}
                    {BigInt(r.announced.minor) === 0n ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setOpen({ do: "void", id: r.id, title: "core.transfer_read.withdraw" })}
                      >
                        {t("core.transfer_read.withdraw")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                <ul className="mt-2 flex flex-col">
                  {r.payers.map((p) => (
                    <li key={p.party_id} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-t py-1">
                      <span className="font-medium">{p.party_name}</span>
                      <span>{money.full(p.assigned)}</span>
                      <span>
                        {t("core.transfer_read.pending")}: {money.full(p.pending)}
                      </span>
                      {r.status === "open" && BigInt(p.pending.minor) > 0n ? (
                        <span className="ms-auto flex gap-2">
                          <Button size="sm" onClick={() => setOpen({ do: "announce", request: r, share: p })}>
                            {t("core.transfer_read.announce")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setOpen({ do: "cancel", request: r, share: p })}
                          >
                            {t("core.transfer_read.cancel")}
                          </Button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                  {r.deposits.map((d) => (
                    <li key={d.id} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-t py-1">
                      <span className="text-success">{t("core.transfer_read.deposit")}</span>
                      <span>{d.party_name}</span>
                      <span className={d.status === "void" ? "line-through" : undefined}>{money.full(d.amount)}</span>
                      <bdi dir="ltr">{d.tracking_code}</bdi>
                      <span>{fmt.date(d.date)}</span>
                      {d.status === "posted" ? (
                        <span className="ms-auto flex gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setOpen({ do: "correct", deposit: d })}
                            data-testid="transfer-correct-open"
                          >
                            {t("core.transfer_read.correct")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setOpen({ do: "void", id: d.id, title: "core.transfer_read.void_deposit" })}
                          >
                            {t("core.transfer_read.void_deposit")}
                          </Button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {open?.do === "new" ? <NewRequestDialog onClose={close} /> : null}
      {open?.do === "assign" ? <AssignDialog request={open.request} onClose={close} /> : null}
      {open?.do === "announce" ? <AnnounceDialog request={open.request} share={open.share} onClose={close} /> : null}
      {open?.do === "cancel" ? (
        <CancelDialog request={open.request} share={open.share} onClose={close} onDone={done} />
      ) : null}
      {open?.do === "correct" ? <CorrectDialog deposit={open.deposit} onClose={close} onDone={done} /> : null}
      {open?.do === "void" ? (
        <FormDialog
          open
          onOpenChange={(o) => !o && close()}
          title={t(open.title)}
          description={t("core.transfer_read.void_description")}
          submitLabel={t(open.title)}
          pending={undo.isPending}
          onSubmit={() => undo.mutate({ id: open.id, date: workingDate() }, { onSuccess: done })}
        >
          <SaveError error={undo.error} />
        </FormDialog>
      ) : null}
    </Screen>
  );
}
