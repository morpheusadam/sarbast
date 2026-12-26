import { capQuery, decCmp, useCoreClient } from "@sarbast/client-core";
import { useBaseUnit } from "./base-unit";
import type { WorkLabel, WorkshopDoc, WorkshopSide } from "@sarbast/client-gold";
import { useFormat } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Ban, Plus, Save, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
  useGoldT,
} from "./lib";
import { QuickParty } from "./quick-party";
import { FormDialog, LookupField, Screen, TextField, walkForm } from "./ui";

/** Groups and kinds of work: what a document is tagged with. */
function useWorkLabels() {
  const q = useGoldQuery("gold.workshop.labels", {});
  return { groups: q.data?.groups ?? [], kinds: q.data?.kinds ?? [] };
}

/** One list of groups or kinds with an inline add row. */
function LabelList({ type, rows }: { type: "group" | "kind"; rows: WorkLabel[] }) {
  const t = useGoldT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.workshop.label_save");
  const remove = useGoldMutation("gold.workshop.label_delete");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim() || save.isPending) return;
    save.mutate(
      { type, code: code.trim(), name: name.trim() },
      {
        onSuccess: () => {
          setCode("");
          setName("");
        },
        onError: (err) => toast.add({ title: errorText(err), type: "error" }),
      },
    );
  };
  return (
    <section className="grid content-start gap-2" data-testid={`workshop-${type}s`}>
      <h3 className="font-medium">{t(`gold.workshop.${type}_title`)}</h3>
      {rows.length === 0 ? <p className="text-muted-foreground">{t("gold.workshop.label_empty")}</p> : null}
      <ul className="grid gap-1">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-2">
            <span>
              <span className="text-muted-foreground tabular-nums">{r.code}</span> {r.name}
            </span>
            <Button
              size="sm"
              variant="ghost"
              aria-label={t("gold.workshop.label_delete")}
              onClick={() =>
                remove.mutate(
                  { type, id: r.id },
                  { onError: (err) => toast.add({ title: errorText(err), type: "error" }) },
                )
              }
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} onKeyDown={walkForm} noValidate className="grid grid-cols-[6rem_1fr_auto] items-end gap-2">
        <TextField
          autoFocus
          label={t("gold.workshop.label_code")}
          value={code}
          onChange={setCode}
          dir="ltr"
          testId={`workshop-${type}-code`}
          example={t("gold.example.code")}
        />
        <TextField
          label={t("gold.workshop.label_name")}
          value={name}
          onChange={setName}
          testId={`workshop-${type}-name`}
          example={t("gold.example.name")}
        />
        <Button type="submit" className="min-h-11" disabled={save.isPending} data-testid={`workshop-${type}-add`}>
          <Plus aria-hidden />
          {t("gold.workshop.label_add")}
        </Button>
      </form>
    </section>
  );
}

const SIDES: readonly WorkshopSide[] = ["issue", "receive", "filings", "loss"];

/** One workshop document: metal out, finished work or filings back, or a written-off loss. */
function WorkshopForm() {
  const t = useGoldT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const baseUnit = useBaseUnit();
  const move = useGoldMutation("gold.workshop.move");
  const labels = useWorkLabels();
  const [group, setGroup] = useState("");
  const [kind, setKind] = useState("");
  const [side, setSide] = useState<WorkshopSide>("issue");
  const [party, setParty] = useState("");
  const [weight, setWeight] = useState("");
  const [purity, setPurity] = useState("750");
  const [wage, setWage] = useState("");
  const [account, setAccount] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);

  const grams = toGrams(weight);
  const perMille = toGrams(purity);
  const goodWeight = grams !== null && decCmp(grams, "0") > 0;
  const goodPurity = perMille !== null && decCmp(perMille, "0") > 0 && decCmp(perMille, "1000") <= 0;
  const charged = side === "receive";
  const wageMinor = wage.trim() ? toMinor(wage) : "0";
  const goodWage = !charged || (wageMinor !== null && BigInt(wageMinor) >= 0n);
  const missing = t("gold.validation.required");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!party || !goodWeight || !goodPurity || !goodWage || move.isPending) return;
    const paid = charged && wageMinor !== null && wageMinor !== "0";
    move.mutate(
      {
        side,
        party_id: party,
        weight: grams,
        purity: perMille,
        wage_minor: paid ? wageMinor : undefined,
        account_id: paid && account ? account : undefined,
        group_id: group || undefined,
        kind_id: kind || undefined,
        note: note.trim() || undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.workshop.saved", { number: r.number }), type: "success" });
          setWeight("");
          setWage("");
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
        label={t("gold.voucher.kind")}
        value={side}
        onChange={(v) => setSide(v as WorkshopSide)}
        options={SIDES.map((s) => ({ value: s, label: t(`gold.workshop.side.${s}`) }))}
        testId="workshop-side"
      />
      <LookupField
        example={t("gold.example.name")}
        label={t("gold.workshop.craftsman")}
        value={party}
        onChange={setParty}
        options={parties}
        error={tried && !party ? missing : null}
        required
        testId="workshop-party"
      />
      <QuickParty onCreated={setParty} />
      <TextField
        label={t("gold.tags.weight")}
        weigh
        value={weight}
        onChange={setWeight}
        dir="ltr"
        inputMode="decimal"
        error={tried && !goodWeight ? t("gold.validation.positive") : null}
        required
        testId="workshop-weight"
        entry="weight"
        example={t("gold.example.weight")}
      />
      <TextField
        label={t("gold.coin.purity")}
        value={purity}
        onChange={setPurity}
        dir="ltr"
        inputMode="decimal"
        error={tried && !goodPurity ? t("gold.error.assay.purity") : null}
        required
        testId="workshop-purity"
        entry="ayar"
        example={t("gold.example.ayar")}
      />
      {charged ? (
        <>
          <TextField
            label={t("gold.workshop.wage")}
            value={wage}
            onChange={setWage}
            dir="ltr"
            inputMode="decimal"
            error={tried && !goodWage ? t("gold.validation.positive") : null}
            testId="workshop-wage"
            entry="money"
            example={t("gold.example.amount")}
          />
          <LookupField
            example={t("gold.example.name")}
            label={t("gold.voucher.account")}
            value={account}
            onChange={setAccount}
            options={(accounts.data ?? [])
              .filter((a) => a.balance.unit === baseUnit)
              .map((a) => ({ value: a.id, label: a.name }))}
            testId="workshop-account"
            none
          />
        </>
      ) : null}
      <LookupField
        label={t("gold.workshop.group")}
        value={group}
        onChange={setGroup}
        options={labels.groups.map((l) => ({ value: l.id, label: l.name }))}
        testId="workshop-group"
        none
      />
      <LookupField
        label={t("gold.workshop.kind")}
        value={kind}
        onChange={setKind}
        options={labels.kinds.map((l) => ({ value: l.id, label: l.name }))}
        testId="workshop-kind"
        none
      />
      <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
      <div className="flex items-end md:col-start-3">
        <Button type="submit" className="min-h-11 w-full" disabled={move.isPending} data-testid="workshop-post">
          <Save aria-hidden />
          {t("gold.common.save")}
        </Button>
      </div>
    </form>
  );
}

export function WorkshopScreen() {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.workshop.list", {});
  const voidIt = useGoldMutation("gold.workshop.void");
  const [voiding, setVoiding] = useState<WorkshopDoc | null>(null);
  const craftsmen = list.data?.craftsmen ?? [];
  const documents = list.data?.documents ?? [];
  const labels = useWorkLabels();

  const docColumns: DataColumn<WorkshopDoc>[] = [
    { id: "number", header: t("gold.voucher.number"), cell: (r) => r.number, sortValue: (r) => r.number },
    { id: "date", header: t("gold.voucher.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "side",
      header: t("gold.voucher.kind"),
      cell: (r) => t(`gold.workshop.side.${r.side}`),
      sortValue: (r) => r.side,
    },
    {
      id: "party",
      header: t("gold.workshop.craftsman"),
      cell: (r) => r.party ?? "—",
      sortValue: (r) => r.party ?? "",
    },
    { id: "group", header: t("gold.workshop.group"), cell: (r) => r.group ?? "—", sortValue: (r) => r.group ?? "" },
    { id: "kind", header: t("gold.workshop.kind"), cell: (r) => r.kind ?? "—", sortValue: (r) => r.kind ?? "" },
    {
      id: "weight",
      header: t("gold.tags.weight"),
      cell: (r) => <span className="tabular-nums">{g.grams(r.weight)}</span>,
      sortValue: (r) => Number(r.weight),
      align: "end",
    },
    {
      id: "purity",
      header: t("gold.coin.purity"),
      cell: (r) => fmt.number(r.purity),
      sortValue: (r) => Number(r.purity),
      align: "end",
    },
    {
      id: "wage",
      header: t("gold.workshop.wage"),
      cell: (r) => <span className="tabular-nums">{r.wage.minor === "0" ? "—" : g.amount(r.wage)}</span>,
      sortValue: (r) => Number(r.wage.minor),
      align: "end",
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (r) =>
        r.void ? (
          <StatusChip tone="debit">{t("gold.assay.state.void")}</StatusChip>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setVoiding(r)}>
            <Ban aria-hidden />
            {t("gold.voucher.void")}
          </Button>
        ),
      align: "end",
    },
  ];

  return (
    <Screen title={t("gold.workshop.title")} description={t("gold.workshop.description")} testId="gold-workshop">
      <WorkshopForm />
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-workshop-1"
          testId="workshop-held"
          caption={t("gold.workshop.held")}
          columns={[
            {
              id: "party",
              header: t("gold.workshop.craftsman"),
              cell: (r) => r.party ?? "—",
              sortValue: (r) => r.party ?? "",
            },
            {
              id: "metal",
              header: t("gold.workshop.metal"),
              cell: (r) => <span className="tabular-nums">{g.grams(r.metal)}</span>,
              sortValue: (r) => Number(r.metal),
              align: "end",
            },
          ]}
          rows={craftsmen}
          rowId={(r) => r.party_id}
          searchText={(r) => r.party ?? ""}
          emptyText={t("gold.workshop.empty")}
        />
        <DataTable
          viewKey="gold-workshop-2"
          testId="workshop-history"
          caption={t("gold.workshop.history")}
          columns={docColumns}
          rows={documents}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.party ?? ""} ${r.group ?? ""} ${r.kind ?? ""}`}
          emptyText={t("gold.workshop.history_empty")}
        />
      </QueryState>
      <div className="grid gap-6 md:grid-cols-2" data-testid="workshop-labels">
        <LabelList type="group" rows={labels.groups} />
        <LabelList type="kind" rows={labels.kinds} />
      </div>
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
          testId="workshop-void-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}
