import { capQuery, decCmp, useCoreClient } from "@sarbast/client-core";
import type { WorkshopDoc, WorkshopSide } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Ban, Save } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
} from "./lib";
import { FormDialog, Screen, SelectField, TextField, walkForm } from "./ui";

const SIDES: readonly WorkshopSide[] = ["issue", "receive", "filings", "loss"];

/** One workshop document: metal out, finished work or filings back, or a written-off loss. */
function WorkshopForm() {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const move = useGoldMutation("gold.workshop.move");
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
      <SelectField
        label={t("gold.voucher.kind")}
        value={side}
        onChange={(v) => setSide(v as WorkshopSide)}
        options={SIDES.map((s) => ({ value: s, label: t(`gold.workshop.side.${s}`) }))}
        testId="workshop-side"
      />
      <SelectField
        label={t("gold.workshop.craftsman")}
        value={party}
        onChange={setParty}
        placeholder={t("gold.common.choose")}
        options={parties}
        error={tried && !party ? missing : null}
        required
        testId="workshop-party"
      />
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
          />
          <SelectField
            label={t("gold.voucher.account")}
            value={account}
            onChange={setAccount}
            placeholder={t("gold.coin.on_account")}
            options={(accounts.data ?? [])
              .filter((a) => a.balance.unit === "IQD")
              .map((a) => ({ value: a.id, label: a.name }))}
            testId="workshop-account"
          />
        </>
      ) : null}
      <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} />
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
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.workshop.list", {});
  const voidIt = useGoldMutation("gold.workshop.void");
  const [voiding, setVoiding] = useState<WorkshopDoc | null>(null);
  const craftsmen = list.data?.craftsmen ?? [];
  const documents = list.data?.documents ?? [];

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
          testId="workshop-history"
          caption={t("gold.workshop.history")}
          columns={docColumns}
          rows={documents}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.party ?? ""}`}
          emptyText={t("gold.workshop.history_empty")}
        />
      </QueryState>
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
