import { capQuery, type DecStr, decAbs, decCmp, decDiv, decMul, decStr, useCoreClient } from "@sarbast/client-core";
import type { Assay } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, Checkbox, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { useSearch } from "@tanstack/react-router";
import { Ban, Calculator, FlaskConical, ListChecks, Plus, Printer, Save } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
  positiveError,
  toGrams,
  toMinor,
  useGoldErrorText,
  useLabOptions,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
  workingDay,
} from "./lib";
import { QuickParty } from "./quick-party";
import { assayChange } from "./assay-math";
import { asDate } from "./closing-options";
import { useBaseUnit } from "./base-unit";
import { AlloyDialog } from "./alloy";
import { OnlineAssay } from "./assay-online";
import { LabFlow } from "./lab-flow";
import { LabEditorDialog, LabManagerDialog, useLabParties } from "./labs";
import { FKeys, ReadOut } from "./ops-ui";
import { DateBox, FormDialog, LookupField, Screen, TextField, walkForm } from "./ui";

/** A purity typed per mille: up to one decimal, above zero and at most 1000. */
function toPurity(text: string): DecStr | null {
  const parsed = toGrams(text);
  if (parsed === null || decCmp(parsed, "0") <= 0 || decCmp(parsed, "1000") > 0) return null;
  return decStr(parsed);
}

/** Typing row for conditional gold taken from a party. */
function ReceiveForm() {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const labs = useLabOptions();
  const receive = useGoldMutation("gold.assay.receive");
  const [party, setParty] = useState("");
  const [weight, setWeight] = useState("");
  const [claimed, setClaimed] = useState("750");
  const [lab, setLab] = useState("");
  const [labRef, setLabRef] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(workingDay);
  const [tried, setTried] = useState(false);

  const grams = toGrams(weight);
  const purity = toPurity(claimed);
  const errors = {
    weight: positiveError(grams, weight),
    claimed: purity ? null : ("gold.error.assay.purity" as const),
  };
  const shown = (key: keyof typeof errors) => {
    const k = errors[key];
    return tried && k ? t(k) : null;
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (receive.isPending || !grams || !purity || Object.values(errors).some(Boolean)) return;
    receive.mutate(
      {
        party_id: party || undefined,
        weight: grams,
        claimed: purity,
        lab_party_id: lab || undefined,
        lab_ref: labRef.trim() || undefined,
        note: note.trim() || undefined,
        date: date ? asDate(date) : undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.assay.saved", { number: r.number }), type: "success" });
          setWeight("");
          setLabRef("");
          setNote("");
          setTried(false);
        },
        onError: (err) => toast.add({ title: errorText(err), type: "error" }),
      },
    );
  };

  return (
    <form onSubmit={submit} onKeyDown={walkForm} noValidate className="grid gap-4 md:grid-cols-3">
      <LookupField
        example={t("gold.example.name")}
        label={t("gold.voucher.party")}
        value={party}
        onChange={setParty}
        options={parties}
        testId="assay-party"
        none
      />
      <QuickParty onCreated={setParty} />
      <TextField
        example={t("gold.example.weight")}
        label={t("gold.tags.weight")}
        weigh
        value={weight}
        onChange={setWeight}
        dir="ltr"
        inputMode="decimal"
        entry="weight"
        error={shown("weight")}
        required
        testId="assay-weight"
      />
      <TextField
        example={t("gold.example.ayar")}
        label={t("gold.assay.claimed")}
        value={claimed}
        onChange={setClaimed}
        dir="ltr"
        inputMode="decimal"
        entry="ayar"
        error={shown("claimed")}
        required
        testId="assay-claimed"
      />
      <LookupField
        example={t("gold.example.name")}
        label={t("gold.assay.lab")}
        value={lab}
        onChange={setLab}
        options={labs}
        testId="assay-lab"
        none
      />
      <TextField
        label={t("gold.assay.lab_ref")}
        value={labRef}
        onChange={setLabRef}
        dir="ltr"
        example={t("gold.example.ref")}
      />
      <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
      <div>
        <span className="mb-1 block text-caption text-muted-foreground">{t("gold.voucher.date")}</span>
        <DateBox value={date} onChange={setDate} />
      </div>
      <div className="flex items-end md:col-start-3">
        <Button type="submit" className="min-h-11 w-full" disabled={receive.isPending} data-testid="assay-receive">
          <Save aria-hidden />
          {t("gold.assay.receive")}
        </Button>
      </div>
    </form>
  );
}

function ResultDialog({ row, onClose }: { row: Assay; onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const result = useGoldMutation("gold.assay.result");
  const [purity, setPurity] = useState("");
  const [after, setAfter] = useState("");
  const [labRef, setLabRef] = useState(row.lab_ref ?? "");
  const [similar, setSimilar] = useState(false);
  const [fee, setFee] = useState("");
  const [feeAccount, setFeeAccount] = useState("");
  const [tried, setTried] = useState(false);
  const labs = useLabParties();
  const baseUnit = useBaseUnit();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const feeMinor = fee.trim() ? toMinor(fee) : null;
  const feeBad = fee.trim() !== "" && (!feeMinor || BigInt(feeMinor) <= 0n);
  const feeNeedsBox = feeMinor !== null && !feeBad && !feeAccount;
  const labPhone = (labs.data ?? []).find((l) => l.name === row.lab)?.phone ?? "";

  const value = toPurity(purity);
  const grams = after.trim() ? toGrams(after) : null;
  const afterBad = after.trim() !== "" && (!grams || decCmp(grams, "0") <= 0 || decCmp(grams, row.weight) > 0);

  // what the lab answer will do to the fine weight we booked, shown before it is saved
  const change = value && !afterBad ? assayChange(grams ?? row.weight, value, row.claimed_fine) : null;
  // the same gold expressed at the base purity 750, as Tahesab shows beside the chosen purity
  const atBase = value ? decDiv(decMul(grams ?? row.weight, value, 6), "750", 3) : null;

  const submit = () => {
    setTried(true);
    if (!value || afterBad || feeBad || feeNeedsBox) return;
    result.mutate(
      {
        id: row.id,
        purity: value,
        weight_after: grams ?? undefined,
        lab_ref: labRef.trim() || undefined,
        apply_similar: similar && labRef.trim() !== "" ? true : undefined,
        fee_minor: feeMinor && !feeBad ? feeMinor : undefined,
        fee_account_id: feeMinor && !feeBad ? feeAccount : undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.assay.result_saved", { number: row.number }), type: "success" });
          if (r.applied)
            toast.add({ title: t("gold.pgops.assay.applied", { count: String(r.applied) }), type: "success" });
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
      title={t("gold.assay.result")}
      description={t("gold.assay.result_hint", { number: row.number, weight: g.grams(row.weight) })}
      submitLabel={t("gold.pgops.assay.result_f6")}
      pending={result.isPending}
      onSubmit={submit}
      testId="assay-result-dialog"
    >
      <FKeys>
        <TextField
          example={t("gold.example.ayar")}
          label={t("gold.assay.purity")}
          value={purity}
          onChange={setPurity}
          dir="ltr"
          inputMode="decimal"
          entry="ayar"
          error={tried && !value ? t("gold.error.assay.purity") : null}
          required
          autoFocus
          testId="assay-purity"
        />
        <TextField
          example={t("gold.example.weight")}
          label={t("gold.assay.weight_after")}
          value={after}
          onChange={setAfter}
          dir="ltr"
          inputMode="decimal"
          entry="weight"
          error={tried && afterBad ? t("gold.error.assay.weight_after") : null}
          testId="assay-after"
        />
        <TextField
          label={t("gold.assay.lab_ref")}
          value={labRef}
          onChange={setLabRef}
          dir="ltr"
          example={t("gold.example.ref")}
        />
        <TextField
          label={t("gold.assay.fee")}
          value={fee}
          onChange={setFee}
          dir="ltr"
          inputMode="decimal"
          error={tried && feeBad ? t("gold.assay.fee_invalid") : null}
          testId="assay-fee"
          entry="money"
          example={t("gold.example.amount")}
        />
        <LookupField
          example={t("gold.example.name")}
          label={t("gold.assay.fee_account")}
          value={feeAccount}
          onChange={setFeeAccount}
          none
          options={(accounts.data ?? [])
            .filter((a) => a.balance.unit === baseUnit)
            .map((a) => ({ value: a.id, label: a.name }))}
          error={tried && feeNeedsBox ? t("gold.assay.fee_account_required") : null}
          testId="assay-fee-account"
        />
        {atBase ? (
          <ReadOut label={t("gold.pgops.assay.at_base")} value={g.gramsPure(atBase)} testId="assay-at-base" />
        ) : null}
        {row.lab ? (
          <ReadOut label={t("gold.pgops.assay.lab_phone")} value={labPhone || "—"} testId="assay-lab-phone-info" />
        ) : null}
        <label className="flex items-center gap-2 text-small">
          <Checkbox
            checked={similar}
            onCheckedChange={(v) => setSimilar(v === true)}
            disabled={!labRef.trim()}
            data-testid="assay-apply-similar"
          />
          {t("gold.pgops.assay.apply_similar")}
        </label>
        {change ? (
          <p className="text-small text-muted-foreground" data-testid="assay-diff-preview">
            {t("gold.assay.diff_preview", { claimed: g.grams(row.claimed_fine), change: g.grams(change) })}
          </p>
        ) : null}
      </FKeys>
    </FormDialog>
  );
}

/** Conditional gold: received at a claimed purity, settled when the lab reports. */
export function AssayScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.assay.list", {});
  const voidIt = useGoldMutation("gold.assay.void");
  const [grading, setGrading] = useState<Assay | null>(null);
  const [voiding, setVoiding] = useState<Assay | null>(null);
  const [addingLab, setAddingLab] = useState(false);
  const [managingLabs, setManagingLabs] = useState(false);
  const [alloying, setAlloying] = useState(false);
  const parties = usePartyOptions();
  const [fParty, setFParty] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [applied, setApplied] = useState({ party: "", from: "", to: "" });
  /* Menu leaves: ?view=pending|done narrows the list by state, ?view=online opens the online result view. */
  const { view } = useSearch({ strict: false }) as { view?: string };
  const stateView = view === "pending" ? "posted" : view === "done" ? "assayed" : null;
  const rows = (list.data ?? []).filter(
    (r) =>
      (!stateView || r.state === stateView) &&
      (!applied.party || r.party === applied.party) &&
      (!applied.from || r.date >= applied.from) &&
      (!applied.to || r.date <= applied.to),
  );

  const purityText = (v: DecStr) => `${fmt.number(v)} ‰`;

  const columns: DataColumn<Assay>[] = [
    { id: "number", header: t("gold.voucher.number"), cell: (r) => r.number, sortValue: (r) => r.number },
    { id: "date", header: t("gold.voucher.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "party",
      header: t("gold.voucher.party"),
      cell: (r) => <span className="font-medium">{r.party}</span>,
      sortValue: (r) => r.party ?? "",
    },
    {
      id: "lab",
      header: t("gold.assay.lab"),
      cell: (r) => [r.lab, r.lab_ref].filter(Boolean).join(" · "),
      sortValue: (r) => r.lab ?? "",
    },
    {
      id: "weight",
      header: t("gold.tags.weight"),
      cell: (r) => <span className="tabular-nums">{g.grams(r.weight)}</span>,
      sortValue: (r) => Number(r.weight),
      align: "end",
    },
    {
      id: "claimed",
      header: t("gold.assay.claimed"),
      cell: (r) => <span className="tabular-nums">{purityText(r.claimed)}</span>,
      sortValue: (r) => Number(r.claimed),
      align: "end",
    },
    {
      id: "purity",
      header: t("gold.assay.purity"),
      cell: (r) => <span className="tabular-nums">{r.purity ? purityText(r.purity) : "—"}</span>,
      sortValue: (r) => Number(r.purity ?? 0),
      align: "end",
    },
    {
      id: "loss",
      header: t("gold.assay.loss"),
      cell: (r) => <span className="tabular-nums">{r.loss ? g.grams(r.loss) : "—"}</span>,
      sortValue: (r) => Number(r.loss ?? 0),
      align: "end",
    },
    {
      id: "change",
      header: t("gold.assay.change"),
      cell: (r) =>
        r.change ? (
          <span className="tabular-nums">
            {g.grams(decAbs(r.change))}
            {decCmp(r.change, "0") === 0
              ? ""
              : ` · ${t(decCmp(r.change, "0") > 0 ? "gold.assay.more" : "gold.assay.less")}`}
          </span>
        ) : (
          "—"
        ),
      sortValue: (r) => Number(r.change ?? 0),
      align: "end",
    },
    {
      id: "state",
      header: t("gold.assay.state"),
      cell: (r) => (
        <StatusChip tone={r.state === "assayed" ? "credit" : r.state === "void" ? "debit" : "warning"}>
          {t(`gold.assay.state.${r.state}`)}
        </StatusChip>
      ),
      sortValue: (r) => r.state,
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (r) =>
        r.state === "void" ? null : (
          <span className="flex justify-end gap-2">
            {r.state === "posted" ? (
              <Button size="sm" onClick={() => setGrading(r)}>
                <FlaskConical aria-hidden />
                {t("gold.assay.result")}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => setVoiding(r)}>
              <Ban aria-hidden />
              {t("gold.voucher.void")}
            </Button>
          </span>
        ),
      align: "end",
    },
  ];

  return (
    <Screen
      title={t("gold.assay.title")}
      description={t("gold.assay.description")}
      testId="gold-assay"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setAlloying(true)} data-testid="assay-alloy">
            <Calculator aria-hidden />
            {t("gold.pgops.alloy.title")}
          </Button>
          <Button variant="outline" onClick={() => setManagingLabs(true)} data-testid="assay-manage-labs">
            <ListChecks aria-hidden />
            {t("gold.pgops.lab.manage")}
          </Button>
          <Button variant="outline" onClick={() => setAddingLab(true)} data-testid="assay-add-lab">
            <Plus aria-hidden />
            {t("gold.assay.add_lab")}
          </Button>
        </div>
      }
    >
      {stateView ? (
        <div role="status" data-testid="assay-view" className="text-small font-medium">
          {t(view === "pending" ? "gold.assay.view.pending" : "gold.assay.view.done")}
        </div>
      ) : null}
      {view === "online" ? <OnlineAssay rows={list.data ?? []} onGrade={setGrading} /> : null}
      <LabFlow current="receive" />
      <ReceiveForm />
      <div className="grid items-end gap-3 md:grid-cols-6" data-testid="assay-filter">
        <LookupField
          example={t("gold.example.name")}
          className="md:col-span-2"
          label={t("gold.voucher.party")}
          value={fParty}
          onChange={setFParty}
          options={parties.map((p) => ({ value: p.label, label: p.label }))}
          testId="assay-filter-party"
          none
        />
        <TextField
          label={t("gold.pgops.assay.from")}
          type="date"
          value={fFrom}
          onChange={setFFrom}
          testId="assay-filter-from"
        />
        <TextField
          label={t("gold.pgops.assay.to")}
          type="date"
          value={fTo}
          onChange={setFTo}
          testId="assay-filter-to"
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => setApplied({ party: fParty, from: fFrom, to: fTo })}
          data-testid="assay-filter-apply"
        >
          {t("gold.pgops.assay.make_list")}
        </Button>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setFParty("");
              setFFrom("");
              setFTo("");
              setApplied({ party: "", from: "", to: "" });
            }}
            data-testid="assay-filter-all"
          >
            {t("gold.pgops.assay.all")}
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label={t("gold.pgops.print_f3")}
            onClick={() => window.print()}
            data-testid="assay-print"
          >
            <Printer aria-hidden />
          </Button>
        </div>
      </div>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-assay-1"
          testId="assay-table"
          caption={t("gold.assay.title")}
          columns={columns}
          rows={rows}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.party ?? ""} ${r.lab_ref ?? ""}`}
          emptyText={t("gold.assay.empty")}
        />
      </QueryState>

      {grading ? <ResultDialog row={grading} onClose={() => setGrading(null)} /> : null}
      {addingLab ? <LabEditorDialog onClose={() => setAddingLab(false)} /> : null}
      {managingLabs ? <LabManagerDialog onClose={() => setManagingLabs(false)} /> : null}
      {alloying ? <AlloyDialog onClose={() => setAlloying(false)} /> : null}
      {voiding ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setVoiding(null))}
          title={t("gold.voucher.void")}
          description={t("gold.voucher.void_confirm", { number: voiding.number })}
          submitLabel={t("gold.voucher.void")}
          pending={voidIt.isPending}
          onSubmit={() =>
            voidIt.mutate(
              { id: voiding.id },
              {
                onSuccess: () => setVoiding(null),
                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
              },
            )
          }
          testId="assay-void-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}
