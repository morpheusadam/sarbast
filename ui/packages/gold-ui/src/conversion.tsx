import type { ConversionDocType, ConversionLine, ConversionList } from "@sarbast/client-gold";
import { decCmp, decDiv, decMul, decSub, type DecStr } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Plus } from "lucide-react";
import { useState } from "react";
import {
  toGrams,
  toMinor,
  workingDay,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  useLabOptions,
  useListNames,
} from "./lib";
import { LabFlow } from "./lab-flow";
import { FKeys, ReadOut, Section } from "./ops-ui";
import { FormDialog, LookupField, Screen, TextField, useNewKey } from "./ui";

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
    {
      id: "doc_type",
      header: t("gold.pgops.conv.doc_type"),
      cell: (l) => (l.doc_type ? t(`gold.pgops.conv.type.${l.doc_type}`) : ""),
    },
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
          viewKey="gold-conversion-1"
          testId="conversion-balances"
          caption={t("gold.conversion.balances")}
          columns={balances}
          rows={list.data?.balances ?? []}
          rowId={(b) => `${b.lab_id ?? ""}-${b.account}`}
          emptyText={t("gold.conversion.empty")}
        />
        <DataTable
          viewKey="gold-conversion-2"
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

const DOC_TYPES: readonly ConversionDocType[] = [
  "misc_to_melt_cond",
  "misc_to_melt_assay",
  "made_to_misc",
  "misc_to_made",
  "made_to_made",
  "misc_to_misc",
  "melt_to_misc",
  "misc_to_melt",
  "melt_to_melt",
];

/** Gold weight expressed at the base purity 750 (Tahesab "تبديل به 750"). */
const atBase = (weight: DecStr | null, purity: DecStr | null): DecStr | null =>
  weight && purity ? (decDiv(decMul(weight, purity, 6), "750", 3) as DecStr) : null;

/**
 * Conversion document (TSANAD_TABDILAT): document type, number, date and note; the gold given ("from") and
 * the gold received ("to") with their 750 equivalents; the difference. F6 / F7 save, Esc closes.
 * The ledger posting stays the "from" side with the kind and account below it.
 */
function ConversionDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const labs = useLabOptions();
  const names = useListNames("made_name");
  const post = useGoldMutation("gold.conversion.post");
  const [docType, setDocType] = useState<ConversionDocType>("misc_to_melt_cond");
  const [docNumber, setDocNumber] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("out");
  const [account, setAccount] = useState<Account>("melt");
  const [lab, setLab] = useState("");
  const [weight, setWeight] = useState("");
  const [qty, setQty] = useState("");
  const [itemName, setItemName] = useState("");
  const [purity, setPurity] = useState("750");
  const [packet, setPacket] = useState("");
  const [toWeight, setToWeight] = useState("");
  const [toQty, setToQty] = useState("");
  const [toName, setToName] = useState("");
  const [toPurity, setToPurity] = useState("750");
  const [fee, setFee] = useState("");
  const [date, setDate] = useState(workingDay);
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const missing = t("gold.validation.required");

  const grams = toGrams(weight);
  const perMille = toGrams(purity);
  const toGramsV = toWeight.trim() ? toGrams(toWeight) : null;
  const toPerMille = toGrams(toPurity);
  const feeMinor = fee.trim() ? toMinor(fee) : null;
  const fromEq = atBase(grams, perMille);
  const toEq = atBase(toGramsV, toPerMille);
  const diff = fromEq && toEq ? decSub(fromEq, toEq) : null;
  const numberBad = docNumber.trim().length > 6;
  const toBad = toWeight.trim() !== "" && (!toGramsV || decCmp(toGramsV, "0") <= 0 || !toPerMille);

  const submit = () => {
    setTried(true);
    if (!grams || !perMille || numberBad || toBad || (fee.trim() !== "" && feeMinor === null)) return;
    const hasTo = toGramsV !== null;
    const extra = {
      doc_type: docType,
      doc_number: docNumber.trim() || undefined,
      item_name: itemName.trim() || undefined,
      qty: qty.trim() || undefined,
      packet_no: packet.trim() || undefined,
      to_weight: hasTo ? toGramsV : undefined,
      to_purity: hasTo ? (toPerMille ?? undefined) : undefined,
      to_name: hasTo ? toName.trim() || undefined : undefined,
      to_qty: hasTo ? toQty.trim() || undefined : undefined,
      fee_minor: hasTo && feeMinor ? feeMinor : undefined,
    };
    const done = () => {
      toast.add({ title: t("gold.conversion.saved"), type: "success" });
      onClose();
    };
    const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
    if (kind === "sample") {
      // Row 116: a sample (anj) is part of the metal sent to the melt: it leaves the melt account and enters the sample account.
      const base = {
        lab_party_id: lab || undefined,
        weight: grams,
        purity: perMille,
        date,
        note: note.trim() || undefined,
      };
      post.mutate(
        { ...base, ...extra, kind: "in", account: "melt" },
        {
          onSuccess: () =>
            post.mutate(
              {
                ...base,
                kind: "out",
                account: "sample",
                doc_type: docType,
                item_name: extra.item_name,
                packet_no: extra.packet_no,
              },
              { onSuccess: done, onError: failed },
            ),
          onError: failed,
        },
      );
      return;
    }
    post.mutate(
      {
        ...extra,
        kind,
        account,
        lab_party_id: lab || undefined,
        weight: grams,
        purity: perMille,
        date,
        note: note.trim() || undefined,
      },
      { onSuccess: done, onError: failed },
    );
  };

  const diffLabel = diff
    ? decCmp(diff, "0") > 0
      ? t("gold.pgops.conv.profit")
      : decCmp(diff, "0") < 0
        ? t("gold.pgops.conv.loss")
        : t("gold.pgops.conv.even")
    : "";

  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.conversion.add")}
      description={t("gold.conversion.description")}
      submitLabel={t("gold.pgops.conv.save_f6")}
      pending={post.isPending}
      onSubmit={submit}
      testId="conversion-dialog"
    >
      <FKeys onF7={submit}>
        <Section title={t("gold.pgops.conv.sec_general")} cols={3} testId="conversion-sec-general">
          <LookupField
            className="sm:col-span-3"
            label={t("gold.pgops.conv.doc_type")}
            value={docType}
            onChange={(v) => setDocType(v as ConversionDocType)}
            options={DOC_TYPES.map((d) => ({ value: d, label: t(`gold.pgops.conv.type.${d}`) }))}
            testId="conversion-doctype"
          />
          <TextField
            label={t("gold.pgops.conv.doc_number")}
            value={docNumber}
            onChange={setDocNumber}
            dir="ltr"
            hint={t("gold.pgops.conv.doc_number_hint")}
            error={tried && numberBad ? t("gold.pgops.conv.number_long") : null}
            testId="conversion-docnumber"
            example={t("gold.example.tracking")}
          />
          <TextField
            label={t("gold.conversion.date")}
            value={date}
            onChange={setDate}
            type="date"
            testId="conversion-date"
          />
          <TextField
            label={t("gold.conversion.note")}
            value={note}
            onChange={setNote}
            testId="conversion-note"
            example={t("gold.example.note")}
          />
          <LookupField
            label={t("gold.conversion.kind")}
            value={kind}
            onChange={(v) => setKind(v as (typeof KINDS)[number])}
            options={KINDS.map((k) => ({ value: k, label: t(`gold.conversion.kinds.${k}`) }))}
            testId="conversion-kind"
          />
          {kind === "sample" ? null : (
            <LookupField
              example={t("gold.example.name")}
              label={t("gold.conversion.account")}
              value={account}
              onChange={(v) => setAccount(v as Account)}
              options={ACCOUNTS.map((a) => ({ value: a, label: t(`gold.conversion.accounts.${a}`) }))}
              testId="conversion-account"
            />
          )}
          <LookupField
            example={t("gold.example.name")}
            label={t("gold.conversion.lab")}
            value={lab}
            onChange={setLab}
            options={labs}
            testId="conversion-lab"
            none
          />
        </Section>

        <Section title={t("gold.pgops.conv.sec_from")} cols={3} testId="conversion-sec-from">
          <TextField
            label={t("gold.conversion.weight")}
            weigh
            value={weight}
            onChange={setWeight}
            dir="ltr"
            inputMode="decimal"
            error={tried && !grams ? missing : undefined}
            required
            autoFocus
            testId="conversion-weight"
            entry="weight"
            example={t("gold.example.weight")}
          />
          <TextField
            label={t("gold.pgops.conv.qty")}
            value={qty}
            onChange={setQty}
            dir="ltr"
            inputMode="decimal"
            testId="conversion-qty"
            entry="number"
            example={t("gold.example.count")}
          />
          <TextField
            label={t("gold.pgops.conv.item_name")}
            value={itemName}
            onChange={setItemName}
            suggestions={names}
            testId="conversion-item"
            example={t("gold.example.item")}
          />
          <TextField
            label={t("gold.conversion.purity")}
            value={purity}
            onChange={setPurity}
            dir="ltr"
            inputMode="decimal"
            error={tried && !perMille ? missing : undefined}
            required
            testId="conversion-purity"
            entry="ayar"
            example={t("gold.example.ayar")}
          />
          <TextField
            label={t("gold.pgops.conv.packet_no")}
            value={packet}
            onChange={setPacket}
            dir="ltr"
            testId="conversion-packet"
            example={t("gold.example.ref")}
          />
          <ReadOut
            label={t("gold.pgops.conv.at_base")}
            value={fromEq ? g.gramsPure(fromEq) : "0"}
            testId="conversion-from-equiv"
          />
        </Section>

        <Section title={t("gold.pgops.conv.sec_to")} cols={3} testId="conversion-sec-to">
          <TextField
            label={t("gold.conversion.weight")}
            weigh
            value={toWeight}
            onChange={setToWeight}
            dir="ltr"
            inputMode="decimal"
            error={tried && toBad ? t("gold.validation.number") : undefined}
            testId="conversion-to-weight"
            entry="weight"
            example={t("gold.example.weight")}
          />
          <TextField
            label={t("gold.pgops.conv.qty")}
            value={toQty}
            onChange={setToQty}
            dir="ltr"
            inputMode="decimal"
            testId="conversion-to-qty"
            entry="number"
            example={t("gold.example.count")}
          />
          <TextField
            label={t("gold.pgops.conv.item_name")}
            value={toName}
            onChange={setToName}
            suggestions={names}
            testId="conversion-to-item"
            example={t("gold.example.item")}
          />
          <TextField
            label={t("gold.conversion.purity")}
            value={toPurity}
            onChange={setToPurity}
            dir="ltr"
            inputMode="decimal"
            testId="conversion-to-purity"
            entry="ayar"
            example={t("gold.example.ayar")}
          />
          <TextField
            label={t("gold.pgops.conv.fee")}
            value={fee}
            onChange={setFee}
            dir="ltr"
            inputMode="decimal"
            error={tried && fee.trim() !== "" && feeMinor === null ? t("gold.validation.number") : undefined}
            testId="conversion-fee"
            entry="money"
            example={t("gold.example.amount")}
          />
          <ReadOut
            label={t("gold.pgops.conv.at_base")}
            value={toEq ? g.gramsPure(toEq) : "0"}
            testId="conversion-to-equiv"
          />
        </Section>

        <Section title={t("gold.pgops.conv.sec_diff")} testId="conversion-sec-diff">
          <ReadOut label={t("gold.pgops.conv.diff")} value={diff ? g.gramsPure(diff) : "0"} testId="conversion-diff" />
          <ReadOut label={t("gold.pgops.conv.profit_loss")} value={diffLabel || "—"} testId="conversion-profit" />
        </Section>
      </FKeys>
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
        example={t("gold.example.note")}
        autoFocus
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
        autoFocus
      />
      <TextField
        label={t("gold.conversion.note")}
        value={note}
        onChange={setNote}
        error={tried && !note.trim() ? t("gold.validation.required") : undefined}
        required
        testId="conversion-close-note"
        example={t("gold.example.note")}
      />
    </FormDialog>
  );
}
