import type { ConversionLine, ConversionList } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toGrams, workingDay, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery, useLabOptions } from "./lib";
import { LabFlow } from "./lab-flow";
import { FormDialog, Screen, SelectField, TextField, useNewKey } from "./ui";

type Account = ConversionLine["account"];
type Balance = ConversionList["balances"][number];

const ACCOUNTS: readonly Account[] = ["melt", "sample"];
const KINDS = ["out", "in", "sample"] as const;

/** Conversion accounts (TP-055): a melt and a sample account per lab, both of which must end at zero. */
export function ConversionScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.conversion.list", {});
  const [voiding, setVoiding] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState<Balance | null>(null);
  useNewKey(() => setAdding(true), !adding);
  const labName = (lab: string | null) => lab ?? t("gold.conversion.no_lab");

  const balances: DataColumn<Balance>[] = [
    { id: "lab", header: t("gold.conversion.lab"), cell: (b) => labName(b.lab) },
    { id: "account", header: t("gold.conversion.account"), cell: (b) => t(`gold.conversion.accounts.${b.account}`) },
    { id: "balance", header: t("gold.conversion.balance"), cell: (b) => g.gramsPure(b.balance), align: "end" },
    {
      id: "status",
      header: t("gold.conversion.status"),
      cell: (b) =>
        Number(b.balance) === 0 ? (
          <StatusChip tone="neutral">{t("gold.conversion.cleared")}</StatusChip>
        ) : (
          <StatusChip tone="warning">{t("gold.conversion.not_cleared")}</StatusChip>
        ),
    },
    {
      id: "actions",
      header: "",
      align: "end",
      cell: (b) =>
        Number(b.balance) === 0 ? null : (
          <Button variant="ghost" size="sm" data-testid="conversion-close" onClick={() => setClosing(b)}>
            {t("gold.conversion.close")}
          </Button>
        ),
    },
  ];

  const lines: DataColumn<ConversionLine>[] = [
    { id: "number", header: t("gold.conversion.number"), cell: (l) => l.number, sortValue: (l) => l.number },
    { id: "date", header: t("gold.conversion.date"), cell: (l) => fmt.date(l.date), sortValue: (l) => l.date },
    { id: "lab", header: t("gold.conversion.lab"), cell: (l) => labName(l.lab) },
    { id: "account", header: t("gold.conversion.account"), cell: (l) => t(`gold.conversion.accounts.${l.account}`) },
    { id: "kind", header: t("gold.conversion.kind"), cell: (l) => t(`gold.conversion.kinds.${l.kind}`) },
    {
      id: "weight",
      header: t("gold.conversion.weight"),
      cell: (l) => (l.kind === "close" ? "" : g.grams(l.weight)),
      align: "end",
    },
    { id: "purity", header: t("gold.conversion.purity"), cell: (l) => l.purity ?? "", align: "end" },
    { id: "fine", header: t("gold.conversion.fine"), cell: (l) => g.gramsPure(l.fine), align: "end" },
    {
      id: "actions",
      header: "",
      align: "end",
      cell: (l) =>
        l.void ? (
          <StatusChip tone="neutral">{t("gold.conversion.voided")}</StatusChip>
        ) : (
          <Button variant="ghost" size="sm" data-testid="conversion-void" onClick={() => setVoiding(l.id)}>
            {t("gold.conversion.void")}
          </Button>
        ),
    },
  ];

  return (
    <Screen
      title={t("gold.conversion.title")}
      description={t("gold.conversion.description")}
      testId="gold-conversion"
      actions={
        <Button onClick={() => setAdding(true)} data-testid="conversion-add">
          <Plus aria-hidden />
          {t("gold.conversion.add")}
        </Button>
      }
    >
      <LabFlow current="send" />
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          testId="conversion-balances"
          caption={t("gold.conversion.balances")}
          columns={balances}
          rows={list.data?.balances ?? []}
          rowId={(b) => `${b.lab_id ?? ""}-${b.account}`}
          emptyText={t("gold.conversion.empty")}
        />
        <DataTable
          testId="conversion-lines"
          caption={t("gold.conversion.lines")}
          columns={lines}
          rows={list.data?.lines ?? []}
          rowId={(l) => l.id}
          searchText={(l) => `${l.number} ${l.lab ?? ""} ${l.note ?? ""}`}
          emptyText={t("gold.conversion.empty")}
        />
      </QueryState>
      {adding ? <ConversionDialog onClose={() => setAdding(false)} /> : null}
      {closing ? <CloseDialog balance={closing} onClose={() => setClosing(null)} /> : null}
      {voiding ? <VoidDialog id={voiding} onClose={() => setVoiding(null)} /> : null}
    </Screen>
  );
}

function ConversionDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const labs = useLabOptions();
  const post = useGoldMutation("gold.conversion.post");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("out");
  const [account, setAccount] = useState<Account>("melt");
  const [lab, setLab] = useState("");
  const [weight, setWeight] = useState("");
  const [purity, setPurity] = useState("");
  const [date, setDate] = useState(workingDay);
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const missing = t("gold.validation.required");

  const submit = () => {
    setTried(true);
    const grams = toGrams(weight);
    const perMille = toGrams(purity);
    if (!grams || !perMille) return;
    if (kind === "sample") {
      // Row 116: a sample (anj) is part of the metal sent to the melt: it leaves the melt account and enters the sample account.
      const base = { lab_party_id: lab || undefined, weight: grams, purity: perMille, date, note: note.trim() || undefined };
      post.mutate(
        { ...base, kind: "in", account: "melt" },
        {
          onSuccess: () =>
            post.mutate(
              { ...base, kind: "out", account: "sample" },
              {
                onSuccess: () => {
                  toast.add({ title: t("gold.conversion.saved"), type: "success" });
                  onClose();
                },
                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
              },
            ),
          onError: (e) => toast.add({ title: errorText(e), type: "error" }),
        },
      );
      return;
    }
    post.mutate(
      {
        kind,
        account,
        lab_party_id: lab || undefined,
        weight: grams,
        purity: perMille,
        date,
        note: note.trim() || undefined,
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.conversion.saved"), type: "success" });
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
      title={t("gold.conversion.add")}
      description={t("gold.conversion.description")}
      submitLabel={t("gold.conversion.save")}
      pending={post.isPending}
      onSubmit={submit}
      testId="conversion-dialog"
    >
      <SelectField
        label={t("gold.conversion.kind")}
        value={kind}
        onChange={(v) => setKind(v as (typeof KINDS)[number])}
        options={KINDS.map((k) => ({ value: k, label: t(`gold.conversion.kinds.${k}`) }))}
        testId="conversion-kind"
      />
      {kind === "sample" ? null : (
        <SelectField
          label={t("gold.conversion.account")}
          value={account}
          onChange={(v) => setAccount(v as Account)}
          options={ACCOUNTS.map((a) => ({ value: a, label: t(`gold.conversion.accounts.${a}`) }))}
          testId="conversion-account"
        />
      )}
      <SelectField
        label={t("gold.conversion.lab")}
        value={lab}
        onChange={setLab}
        options={labs}
        placeholder={t("gold.conversion.no_lab")}
        testId="conversion-lab"
      />
      <TextField
        label={t("gold.conversion.weight")}
        value={weight}
        onChange={setWeight}
        inputMode="decimal"
        error={tried && !toGrams(weight) ? missing : undefined}
        required
        testId="conversion-weight"
      />
      <TextField
        label={t("gold.conversion.purity")}
        value={purity}
        onChange={setPurity}
        inputMode="decimal"
        error={tried && !toGrams(purity) ? missing : undefined}
        required
        testId="conversion-purity"
      />
      <TextField
        label={t("gold.conversion.date")}
        value={date}
        onChange={setDate}
        type="date"
        testId="conversion-date"
      />
      <TextField label={t("gold.conversion.note")} value={note} onChange={setNote} testId="conversion-note" />
    </FormDialog>
  );
}

/** Writes a conversion balance off to the weight profit/loss account, after a preview, with a date and a reason. */
function VoidDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const post = useGoldMutation("gold.conversion.void");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);

  const submit = () => {
    setTried(true);
    if (!reason.trim()) return;
    post.mutate(
      { id, reason: reason.trim() },
      { onSuccess: onClose, onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.conversion.void_title")}
      description={t("gold.conversion.void_body")}
      submitLabel={t("gold.conversion.void")}
      pending={post.isPending}
      onSubmit={submit}
      testId="conversion-void-dialog"
    >
      <TextField
        label={t("gold.conversion.void_reason")}
        value={reason}
        onChange={setReason}
        error={tried && !reason.trim() ? t("gold.validation.required") : undefined}
        required
        testId="conversion-void-reason"
      />
    </FormDialog>
  );
}

function CloseDialog({ balance, onClose }: { balance: Balance; onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const post = useGoldMutation("gold.conversion.post");
  const [date, setDate] = useState(workingDay);
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const account = t(`gold.conversion.accounts.${balance.account}`);

  const submit = () => {
    setTried(true);
    if (!note.trim()) return;
    post.mutate(
      { kind: "close", account: balance.account, lab_id: balance.lab_id ?? undefined, date, note: note.trim() },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.conversion.saved"), type: "success" });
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
      title={t("gold.conversion.close")}
      description={t("gold.conversion.close_preview", {
        weight: g.grams(balance.balance),
        account,
        lab: balance.lab ?? t("gold.conversion.no_lab"),
      })}
      submitLabel={t("gold.conversion.close")}
      pending={post.isPending}
      onSubmit={submit}
      testId="conversion-close-dialog"
    >
      <TextField
        label={t("gold.conversion.date")}
        value={date}
        onChange={setDate}
        type="date"
        testId="conversion-close-date"
      />
      <TextField
        label={t("gold.conversion.note")}
        value={note}
        onChange={setNote}
        error={tried && !note.trim() ? t("gold.validation.required") : undefined}
        required
        testId="conversion-close-note"
      />
    </FormDialog>
  );
}
