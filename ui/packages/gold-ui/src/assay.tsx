import { type DecStr, decAbs, decCmp, decStr } from "@sarbast/client-core";
import type { Assay, AssayLab } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Ban, FlaskConical, Pencil, Plus, Save } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  positiveError,
  toGrams,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
} from "./lib";
import { FormDialog, Screen, SelectField, TextField, walkForm } from "./ui";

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
  const labs = useGoldQuery("gold.lab.list", {}).data ?? [];
  const receive = useGoldMutation("gold.assay.receive");
  const [party, setParty] = useState("");
  const [weight, setWeight] = useState("");
  const [claimed, setClaimed] = useState("750");
  const [lab, setLab] = useState("");
  const [labRef, setLabRef] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);

  const grams = toGrams(weight);
  const purity = toPurity(claimed);
  const errors = {
    party: party ? null : ("gold.validation.required" as const),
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
        party_id: party,
        weight: grams,
        claimed: purity,
        lab_id: lab || undefined,
        lab_ref: labRef.trim() || undefined,
        note: note.trim() || undefined,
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
      <SelectField
        label={t("gold.voucher.party")}
        value={party}
        onChange={setParty}
        placeholder={t("gold.common.choose")}
        options={parties}
        error={shown("party")}
        required
        testId="assay-party"
      />
      <TextField
        label={t("gold.tags.weight")}
        weigh
        value={weight}
        onChange={setWeight}
        dir="ltr"
        inputMode="decimal"
        error={shown("weight")}
        required
        testId="assay-weight"
      />
      <TextField
        label={t("gold.assay.claimed")}
        value={claimed}
        onChange={setClaimed}
        dir="ltr"
        inputMode="decimal"
        error={shown("claimed")}
        required
        testId="assay-claimed"
      />
      <SelectField
        label={t("gold.assay.lab")}
        value={lab}
        onChange={setLab}
        placeholder={t("gold.assay.no_lab")}
        options={labs.map((l) => ({ value: l.id, label: l.name }))}
        testId="assay-lab"
      />
      <TextField label={t("gold.assay.lab_ref")} value={labRef} onChange={setLabRef} dir="ltr" />
      <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} />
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
  const [tried, setTried] = useState(false);

  const value = toPurity(purity);
  const grams = after.trim() ? toGrams(after) : null;
  const afterBad = after.trim() !== "" && (!grams || decCmp(grams, "0") <= 0 || decCmp(grams, row.weight) > 0);

  const submit = () => {
    setTried(true);
    if (!value || afterBad) return;
    result.mutate(
      { id: row.id, purity: value, weight_after: grams ?? undefined, lab_ref: labRef.trim() || undefined },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.assay.result_saved", { number: row.number }), type: "success" });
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
      submitLabel={t("gold.assay.result")}
      pending={result.isPending}
      onSubmit={submit}
      testId="assay-result-dialog"
    >
      <TextField
        label={t("gold.assay.purity")}
        value={purity}
        onChange={setPurity}
        dir="ltr"
        inputMode="decimal"
        error={tried && !value ? t("gold.error.assay.purity") : null}
        required
        autoFocus
        testId="assay-purity"
      />
      <TextField
        label={t("gold.assay.weight_after")}
        value={after}
        onChange={setAfter}
        dir="ltr"
        inputMode="decimal"
        error={tried && afterBad ? t("gold.error.assay.weight_after") : null}
        testId="assay-after"
      />
      <TextField label={t("gold.assay.lab_ref")} value={labRef} onChange={setLabRef} dir="ltr" />
    </FormDialog>
  );
}

function LabDialog({ lab, onClose }: { lab?: AssayLab; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.lab.save");
  const [name, setName] = useState(lab?.name ?? "");
  const [phone, setPhone] = useState(lab?.phone ?? "");
  const [address, setAddress] = useState(lab?.address ?? "");
  const [tried, setTried] = useState(false);

  const submit = () => {
    setTried(true);
    if (!name.trim()) return;
    save.mutate(
      { id: lab?.id, name: name.trim(), phone: phone.trim() || undefined, address: address.trim() || undefined },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.assay.lab_saved"), type: "success" });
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
      title={t(lab ? "gold.assay.edit_lab" : "gold.assay.add_lab")}
      submitLabel={t(lab ? "gold.assay.edit_lab" : "gold.assay.add_lab")}
      pending={save.isPending}
      onSubmit={submit}
      testId="assay-lab-dialog"
    >
      <TextField
        label={t("gold.assay.lab_name")}
        value={name}
        onChange={setName}
        error={tried && !name.trim() ? t("gold.validation.required") : null}
        required
        autoFocus
        testId="assay-lab-name"
      />
      <TextField label={t("gold.assay.lab_phone")} value={phone} onChange={setPhone} dir="ltr" inputMode="tel" />
      <TextField label={t("gold.assay.lab_address")} value={address} onChange={setAddress} />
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
  const [editLab, setEditLab] = useState<AssayLab | null>(null);
  const labList = useGoldQuery("gold.lab.list", {}).data ?? [];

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
        <Button variant="outline" onClick={() => setAddingLab(true)} data-testid="assay-add-lab">
          <Plus aria-hidden />
          {t("gold.assay.add_lab")}
        </Button>
      }
    >
      <ReceiveForm />
      {labList.length ? (
        <div className="flex flex-wrap gap-2" data-testid="assay-labs">
          {labList.map((l) => (
            <Button key={l.id} size="sm" variant="outline" onClick={() => setEditLab(l)}>
              <Pencil aria-hidden />
              {l.name}
            </Button>
          ))}
        </div>
      ) : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          testId="assay-table"
          caption={t("gold.assay.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.party ?? ""} ${r.lab_ref ?? ""}`}
          emptyText={t("gold.assay.empty")}
        />
      </QueryState>

      {grading ? <ResultDialog row={grading} onClose={() => setGrading(null)} /> : null}
      {addingLab ? <LabDialog onClose={() => setAddingLab(false)} /> : null}
      {editLab ? <LabDialog lab={editLab} onClose={() => setEditLab(null)} /> : null}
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
