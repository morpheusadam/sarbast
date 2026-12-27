import { isRateStale } from "@sarbast/client-core";
import type { IsoDate } from "@sarbast/client-core/contract";
import type { CommitmentItem } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Pencil, Plus, RotateCcw, Undo2 } from "lucide-react";
import { useState } from "react";
import {
  KARATS,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
  workingDay,
} from "./lib";
import { FxFields, StaleRateDialog, useFx } from "./fx-pick";
import { QuickParty } from "./quick-party";
import { FormDialog, LookupField, Screen, TextField, useNewKey } from "./ui";

const DIRECTIONS: readonly CommitmentItem["direction"][] = ["buy", "sell"];

/** Forward deals and gold commitments (exam row 97): a register with a due date; nothing posts. */
export function CommitmentsScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const toast = useToast();
  const list = useGoldQuery("gold.commitment.list", {});
  const report = useGoldQuery("gold.commitment.report", {});
  const reopen = useGoldMutation("gold.commitment.settle");
  const [editing, setEditing] = useState<CommitmentItem | "new" | null>(null);
  const [settling, setSettling] = useState<CommitmentItem | null>(null);
  useNewKey(() => setEditing("new"), editing === null && settling === null);

  const columns: DataColumn<CommitmentItem>[] = [
    {
      id: "due",
      header: t("gold.commitment.due"),
      cell: (c) => fmt.date(c.due_date),
      sortValue: (c) => c.due_date,
    },
    {
      id: "direction",
      header: t("gold.commitment.direction"),
      cell: (c) => t(`gold.commitment.directions.${c.direction}`),
    },
    { id: "party", header: t("gold.commitment.party"), cell: (c) => c.party ?? "", sortValue: (c) => c.party ?? "" },
    { id: "weight", header: t("gold.commitment.weight"), cell: (c) => g.grams(c.weight), align: "end" },
    { id: "karat", header: t("gold.commitment.karat"), cell: (c) => g.karat(c.karat as 18), align: "end" },
    { id: "rate", header: t("gold.commitment.rate"), cell: (c) => g.money(c.rate), align: "end" },
    {
      id: "amount",
      header: t("gold.commitment.amount"),
      cell: (c) =>
        c.base_amount && c.base_amount.unit !== c.amount.unit
          ? `${g.money(c.amount)} (${g.money(c.base_amount)})`
          : g.money(c.amount),
      align: "end",
    },
    {
      id: "status",
      header: t("gold.commitment.status"),
      cell: (c) =>
        c.settled_date ? (
          <StatusChip tone="neutral">{t("gold.commitment.settled_on", { date: fmt.date(c.settled_date) })}</StatusChip>
        ) : c.overdue ? (
          <StatusChip tone="loss">{t("gold.commitment.overdue")}</StatusChip>
        ) : (
          <StatusChip tone="warning">{t("gold.commitment.open")}</StatusChip>
        ),
    },
    {
      id: "actions",
      header: "",
      align: "end",
      cell: (c) => (
        <span className="inline-flex gap-1">
          {c.settled_date ? null : (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`${t("gold.commitment.edit")}: ${c.party ?? ""}`}
              onClick={() => setEditing(c)}
            >
              <Pencil aria-hidden />
            </Button>
          )}
          {c.settled_date ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={reopen.isPending}
              data-testid="commitment-reopen"
              onClick={() =>
                reopen.mutate(
                  { id: c.id, undo: true },
                  { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
                )
              }
            >
              <RotateCcw aria-hidden />
              {t("gold.commitment.reopen")}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" data-testid="commitment-settle" onClick={() => setSettling(c)}>
              <Undo2 aria-hidden />
              {t("gold.commitment.settle")}
            </Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <Screen
      title={t("gold.commitment.title")}
      description={t("gold.commitment.description")}
      testId="gold-commitments"
      actions={
        <Button onClick={() => setEditing("new")} data-testid="commitment-add">
          <Plus aria-hidden />
          {t("gold.commitment.add")}
        </Button>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        {report.data && report.data.open > 0 ? (
          <section aria-label={t("gold.commitment.report")} data-testid="commitment-report" className="mb-4">
            <h2 className="mb-2 text-sm font-medium">
              {t("gold.commitment.report")}:{" "}
              {t("gold.commitment.summary", {
                open: fmt.number(String(report.data.open)),
                overdue: fmt.number(String(report.data.overdue)),
              })}
            </h2>
            <ul className="grid gap-1 text-sm">
              {report.data.groups.map((r) => (
                <li key={`${r.direction}-${r.karat}`} className="flex justify-between gap-4 border-b py-1">
                  <span>
                    {t(`gold.commitment.directions.${r.direction}`)} · {g.karat(r.karat as 18)}
                  </span>
                  <span className="tabular-nums">
                    {t("gold.commitment.report_line", {
                      count: fmt.number(String(r.count)),
                      weight: g.grams(r.weight),
                      amount: g.money(r.amount),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <DataTable
          viewKey="gold-commitments-1"
          testId="commitment-table"
          caption={t("gold.commitment.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(c) => c.id}
          searchText={(c) => `${c.party ?? ""} ${c.note ?? ""} ${c.settled_ref ?? ""}`}
          emptyText={t("gold.commitment.empty")}
        />
      </QueryState>
      {editing ? <CommitmentDialog item={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      {settling ? <SettleDialog item={settling} onClose={() => setSettling(null)} /> : null}
    </Screen>
  );
}

function CommitmentDialog({ item, onClose }: { item: CommitmentItem | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const save = useGoldMutation("gold.commitment.save");
  const [direction, setDirection] = useState<CommitmentItem["direction"]>(item?.direction ?? "buy");
  const [party, setParty] = useState(item?.party_id ?? "");
  const [weight, setWeight] = useState(item?.weight ?? "");
  const [karat, setKarat] = useState(String(item?.karat ?? 18));
  const [rate, setRate] = useState(item ? item.rate.minor : "");
  const [due, setDue] = useState(item?.due_date ?? "");
  const [note, setNote] = useState(item?.note ?? "");
  const [tried, setTried] = useState(false);
  const fx = useFx(undefined, { unit: item?.unit, fx_rate: item?.rate_source === "manual" ? item.fx_rate : null });
  const [staleMsg, setStaleMsg] = useState<string | null>(null);
  const missing = t("gold.validation.required");
  const grams = toGrams(weight);
  const minor = toMinor(rate);

  const submit = (staleOk = false) => {
    setTried(true);
    if (fx.missing || !party || !due || grams === null || Number(grams) <= 0 || minor === null || Number(minor) <= 0)
      return;
    save.mutate(
      {
        id: item?.id,
        direction,
        party_id: party,
        weight: grams,
        karat: Number(karat),
        rate_minor: minor,
        due_date: due as IsoDate,
        date: (item?.date ?? workingDay()) as IsoDate,
        note: note.trim() || undefined,
        ...fx.props(staleOk),
      },
      {
        onSuccess: onClose,
        onError: (e) => {
          if (isRateStale(e) && !staleOk) setStaleMsg(errorText(e));
          else toast.add({ title: errorText(e), type: "error" });
        },
      },
    );
  };

  return (
    <>
      <FormDialog
        open
        onOpenChange={(o) => (o ? undefined : onClose())}
        title={t(item ? "gold.commitment.edit" : "gold.commitment.add")}
        description={t("gold.commitment.description")}
        submitLabel={t("gold.commitment.save")}
        pending={save.isPending}
        onSubmit={() => submit()}
        wide
        testId="commitment-dialog"
      >
        <LookupField
          example={t("gold.example.direction")}
          label={t("gold.commitment.direction")}
          value={direction}
          onChange={(v) => setDirection(v as CommitmentItem["direction"])}
          options={DIRECTIONS.map((k) => ({ value: k, label: t(`gold.commitment.directions.${k}`) }))}
          testId="commitment-direction"
        />
        <LookupField
          label={t("gold.commitment.party")}
          value={party}
          onChange={setParty}
          options={parties}
          example={t("gold.example.name")}
          error={tried && !party ? missing : undefined}
          required
          testId="commitment-party"
        />
        <QuickParty onCreated={setParty} />
        <TextField
          label={t("gold.commitment.weight")}
          value={weight}
          onChange={setWeight}
          inputMode="decimal"
          entry="weight"
          example={t("gold.example.weight")}
          autoFocus
          error={tried && (grams === null || Number(grams) <= 0) ? missing : undefined}
          required
          testId="commitment-weight"
        />
        <LookupField
          example={t("gold.example.ayar")}
          label={t("gold.commitment.karat")}
          value={karat}
          onChange={setKarat}
          options={KARATS.map((k) => ({ value: String(k), label: String(k) }))}
          testId="commitment-karat"
        />
        <TextField
          label={t("gold.commitment.rate")}
          value={rate}
          onChange={setRate}
          inputMode="decimal"
          entry="money"
          example={t("gold.example.rate")}
          error={tried && (minor === null || Number(minor) <= 0) ? missing : undefined}
          required
          testId="commitment-rate"
        />
        <FxFields fx={fx} testId="commitment" error={tried && fx.missing ? missing : null} />
        <TextField
          label={t("gold.commitment.due")}
          value={due}
          onChange={setDue}
          type="date"
          error={tried && !due ? missing : undefined}
          required
          testId="commitment-due"
        />
        <TextField
          label={t("gold.commitment.note")}
          value={note}
          onChange={setNote}
          example={t("gold.example.note")}
          testId="commitment-note"
        />
      </FormDialog>
      {staleMsg ? (
        <StaleRateDialog
          message={staleMsg}
          pending={save.isPending}
          onConfirm={() => submit(true)}
          onClose={() => setStaleMsg(null)}
        />
      ) : null}
    </>
  );
}

/** Marks the deal carried out; the reference names the voucher or fixing that settled it. */
function SettleDialog({ item, onClose }: { item: CommitmentItem; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const settle = useGoldMutation("gold.commitment.settle");
  const [date, setDate] = useState(workingDay());
  const [ref, setRef] = useState("");
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.commitment.settle")}
      description={t("gold.commitment.settle_hint")}
      submitLabel={t("gold.commitment.settle")}
      pending={settle.isPending}
      onSubmit={() =>
        settle.mutate(
          { id: item.id, date: date as IsoDate, ...(ref.trim() ? { ref: ref.trim() } : {}) },
          { onSuccess: onClose, onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
        )
      }
      testId="commitment-settle-dialog"
    >
      <TextField
        label={t("gold.commitment.settle_date")}
        value={date}
        onChange={setDate}
        type="date"
        autoFocus
        testId="commitment-settle-date"
      />
      <TextField
        label={t("gold.commitment.settle_ref")}
        value={ref}
        onChange={setRef}
        example={t("gold.example.ref")}
        testId="commitment-settle-ref"
      />
    </FormDialog>
  );
}
