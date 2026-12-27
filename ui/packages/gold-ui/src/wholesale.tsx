import { isOverLimit, isRateStale, decAbs, decCmp, decSum, vatOf } from "@sarbast/client-core";
import type { Karat, WholesaleTx, Wholesaler } from "@sarbast/client-gold";
import { useFormat } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  QueryState,
  StatCard,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Building2, Plus } from "lucide-react";
import { useState } from "react";
import {
  KARATS,
  positiveError,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useCreateSupplier,
  useGoldQuery,
  useSupplierOptions,
  useGoldT,
} from "./lib";
import { FxFields, StaleRateDialog, useFx } from "./fx-pick";
import { FormDialog, LookupField, Screen, TextField, useNewKey } from "./ui";
import { PickField } from "./pick-field";
import { useVatRate, VatToggle } from "./vat";

const DIRECTIONS = ["issue", "receive"] as const;

function TxDialog({
  wholesalers,
  initial,
  onClose,
}: {
  wholesalers: readonly Wholesaler[];
  initial: string;
  onClose: () => void;
}) {
  const t = useGoldT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const tx = useGoldMutation("gold.wholesale.tx");
  const [party, setParty] = useState(initial);
  const suppliers = useSupplierOptions();
  const createSupplier = useCreateSupplier();
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [addTried, setAddTried] = useState(false);
  /** Every supplier, plus any party that already holds wholesale movements. */
  const partyOptions = [
    ...wholesalers.map((w) => ({ value: w.id, label: w.name })),
    ...suppliers.filter((s) => !wholesalers.some((w) => w.id === s.id)).map((s) => ({ value: s.id, label: s.name })),
  ];
  const [direction, setDirection] = useState<WholesaleTx["direction"]>("issue");
  const [weight, setWeight] = useState("");
  const [karat, setKarat] = useState<Karat>(21);
  const [wage, setWage] = useState("");
  const [note, setNote] = useState("");
  const vatRate = useVatRate();
  const [taxExempt, setTaxExempt] = useState(false);
  const [tried, setTried] = useState(false);
  const fx = useFx();
  const [staleMsg, setStaleMsg] = useState<string | null>(null);
  /** The refusal text and the entry it was about; changing the entry drops it. */
  const [over, setOver] = useState<{ entry: string; message: string } | null>(null);
  const entry = [party, direction, weight, karat, wage].join("|");
  const overLimit = over?.entry === entry ? over.message : null;
  const grams = toGrams(weight);
  const wageMinor = wage.trim() ? toMinor(wage) : "0";
  const weightKey = positiveError(grams, weight);
  const wageKey = wage.trim() ? positiveError(wageMinor, wage, true) : null;

  const addWholesaler = () => {
    setAddTried(true);
    if (!newName.trim()) return;
    createSupplier.mutate(
      { name: newName.trim(), phone: newPhone.trim() },
      {
        onSuccess: (p) => {
          setParty(p.id);
          setAdding(false);
          setNewName("");
          setNewPhone("");
          setAddTried(false);
          toast.add({ title: t("gold.wholesale.created", { name: p.name }), type: "success" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  const submit = (staleOk = false) => {
    setTried(true);
    if (fx.missing || !party || weightKey || wageKey || !grams || wageMinor === null) return;
    tx.mutate(
      {
        party_id: party,
        direction,
        weight: grams,
        karat,
        wage_minor: wageMinor as WholesaleTx["wage_minor"],
        tax_exempt: taxExempt || undefined,
        note: note.trim(),
        over_limit_ok: overLimit ? true : undefined,
        ...fx.props(staleOk),
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.wholesale.saved"), type: "success" });
          onClose();
        },
        onError: (e) => {
          if (isOverLimit(e)) setOver({ entry, message: errorText(e) });
          else if (isRateStale(e) && !staleOk) setStaleMsg(errorText(e));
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
        title={t("gold.wholesale.new_tx")}
        description={t("gold.wholesale.new_tx_hint")}
        submitLabel={t(overLimit ? "core.credit.post_anyway" : "gold.common.save")}
        pending={tx.isPending}
        onSubmit={() => submit()}
        testId="wholesale-dialog"
      >
        {overLimit ? (
          <p role="alert" className="text-small text-debit">
            {overLimit}
          </p>
        ) : null}
        <PickField
          example={t("gold.example.name")}
          label={t("gold.wholesale.party")}
          value={party}
          onChange={setParty}
          options={partyOptions}
          error={tried && !party ? t("gold.validation.required") : null}
          required
          testId="wholesale-party"
          autoFocus
        />
        {adding ? (
          <div
            className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-2"
            data-testid="wholesale-new-party"
          >
            <TextField
              label={t("gold.wholesale.new_party_name")}
              value={newName}
              onChange={setNewName}
              error={addTried && !newName.trim() ? t("gold.validation.required") : null}
              required
              testId="wholesale-new-name"
              example={t("gold.example.name")}
            />
            <TextField
              example={t("gold.example.phone")}
              label={t("gold.wholesale.new_party_phone")}
              value={newPhone}
              onChange={setNewPhone}
              dir="ltr"
              inputMode="tel"
              testId="wholesale-new-phone"
            />
            <div className="flex gap-2 md:col-span-2">
              <Button
                type="button"
                onClick={addWholesaler}
                disabled={createSupplier.isPending}
                data-testid="wholesale-new-save"
              >
                {t("gold.wholesale.new_party_save")}
              </Button>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                {t("gold.common.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAdding(true)}
            data-testid="wholesale-new-party-open"
          >
            <Plus aria-hidden />
            {t("gold.wholesale.new_party")}
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("gold.wholesale.direction")}>
          {DIRECTIONS.map((d) => (
            <Button
              key={d}
              type="button"
              role="radio"
              aria-checked={direction === d}
              variant={direction === d ? "default" : "outline"}
              className="min-h-11"
              onClick={() => setDirection(d)}
            >
              {d === "issue" ? <ArrowUpRight aria-hidden /> : <ArrowDownLeft aria-hidden />}
              {t(`gold.wholesale.dir.${d}`)}
            </Button>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <TextField
            label={t("gold.tags.weight")}
            weigh
            value={weight}
            onChange={setWeight}
            dir="ltr"
            inputMode="decimal"
            error={tried && weightKey ? t(weightKey) : null}
            required
            testId="wholesale-weight"
            entry="weight"
            example={t("gold.example.weight")}
          />
          <LookupField
            example={t("gold.example.ayar")}
            label={t("gold.tags.karat")}
            value={String(karat)}
            onChange={(v) => setKarat(Number(v) as Karat)}
            options={KARATS.map((k) => ({ value: String(k), label: g.karat(k) }))}
          />
          <TextField
            label={t("gold.wholesale.wage")}
            value={wage}
            onChange={setWage}
            dir="ltr"
            inputMode="decimal"
            error={tried && wageKey ? t(wageKey) : null}
            hint={t("gold.wholesale.wage_hint")}
            entry="money"
            example={t("gold.example.amount")}
          />
          <FxFields fx={fx} testId="wholesale" error={tried && fx.missing ? t("gold.validation.required") : null} />
          {vatRate !== "0" && direction === "issue" && wageMinor && wageMinor !== "0" ? (
            <VatToggle
              rate={vatRate}
              tax={taxExempt ? "0" : vatOf(wageMinor, vatRate)}
              exempt={taxExempt}
              onChange={setTaxExempt}
            />
          ) : null}
          <TextField
            label={t("gold.wholesale.note")}
            value={note}
            onChange={setNote}
            example={t("gold.example.note")}
          />
        </div>
      </FormDialog>
      {staleMsg ? (
        <StaleRateDialog
          message={staleMsg}
          pending={tx.isPending}
          onConfirm={() => submit(true)}
          onClose={() => setStaleMsg(null)}
        />
      ) : null}
    </>
  );
}

/** Wholesalers (bonakdar): gold issued for making and received back, with wage owed. */
export function WholesaleScreen() {
  const t = useGoldT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.wholesale.list", {});
  const [dialog, setDialog] = useState<string | null>(null);
  const rows = list.data ?? [];
  const goldOut = decSum(rows.filter((w) => decCmp(w.gold_21, "0") > 0).map((w) => w.gold_21));
  const goldIn = decSum(rows.filter((w) => decCmp(w.gold_21, "0") < 0).map((w) => decAbs(w.gold_21)));

  const columns: DataColumn<Wholesaler>[] = [
    {
      id: "name",
      header: t("gold.wholesale.party"),
      cell: (r) => <span className="font-medium">{r.name}</span>,
      sortValue: (r) => r.name,
    },
    { id: "city", header: t("gold.wholesale.city"), cell: (r) => r.city, sortValue: (r) => r.city, hideable: true },
    {
      id: "gold",
      header: t("gold.fixing.grams_21"),
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          <span className="tabular-nums">{g.grams750(decAbs(r.gold_21))}</span>
          <StatusChip tone={decCmp(r.gold_21, "0") > 0 ? "debit" : "credit"}>
            {t(decCmp(r.gold_21, "0") > 0 ? "gold.fixing.side_owes_us" : "gold.fixing.side_we_owe")}
          </StatusChip>
        </span>
      ),
      sortValue: (r) => Number(r.gold_21),
      align: "end",
    },
    {
      id: "cash",
      header: t("gold.wholesale.cash"),
      cell: (r) => <Amount value={fmt.amount(r.cash)} tone={r.cash.minor.startsWith("-") ? "credit" : "debit"} />,
      sortValue: (r) => BigInt(r.cash.minor),
      align: "end",
    },
    { id: "last", header: t("gold.wholesale.last_tx"), cell: (r) => fmt.date(r.last_tx), sortValue: (r) => r.last_tx },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setDialog(r.id)}>
          <ArrowLeftRight aria-hidden />
          {t("gold.wholesale.record")}
        </Button>
      ),
      align: "end",
    },
  ];

  useNewKey(() => setDialog(""), list.data !== undefined);

  return (
    <Screen
      title={t("gold.wholesale.title")}
      description={t("gold.wholesale.description")}
      actions={
        <Button onClick={() => setDialog("")} disabled={!list.data} data-testid="wholesale-new">
          <ArrowLeftRight aria-hidden />
          {t("gold.wholesale.new_tx")}
        </Button>
      }
      testId="gold-wholesale"
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={6}
      >
        <div className="grid gap-4 md:grid-cols-3">
          <StatCard label={t("gold.wholesale.count")} icon={Building2} value={fmt.number(String(rows.length))} />
          <StatCard
            label={t("gold.wholesale.gold_out")}
            icon={ArrowUpRight}
            value={g.grams750(goldOut)}
            hint={t("gold.wholesale.gold_out_hint")}
          />
          <StatCard
            label={t("gold.wholesale.gold_in")}
            icon={ArrowDownLeft}
            value={g.grams750(goldIn)}
            hint={t("gold.wholesale.gold_in_hint")}
          />
        </div>
        <DataTable
          viewKey="gold-wholesale"
          testId="wholesale-table"
          caption={t("gold.wholesale.title")}
          columns={columns}
          rows={rows}
          rowId={(r) => r.id}
          searchText={(r) => `${r.name} ${r.city}`}
          initialSort={{ id: "last", desc: true }}
          emptyText={t("gold.wholesale.empty")}
        />
      </QueryState>
      {dialog !== null && list.data ? (
        <TxDialog wholesalers={list.data} initial={dialog} onClose={() => setDialog(null)} />
      ) : null}
    </Screen>
  );
}
