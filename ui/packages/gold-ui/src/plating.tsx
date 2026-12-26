import { capQuery, isOverLimit, useCoreClient } from "@sarbast/client-core";
import { useBaseUnit } from "./base-unit";
import type { Plating, PlatingDoc } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Ban, Pencil, Plus, Save } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  positiveError,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
} from "./lib";
import { QuickParty } from "./quick-party";
import { PlatersDialog } from "./platers";
import { FormDialog, LookupField, Screen, TextField, useNewKey, walkForm } from "./ui";

type Side = PlatingDoc["side"];
const SIDES: readonly Side[] = ["sell", "buy"];

/** One plating document: bill a customer or record the plater's charge. */
function PlatingForm({ kinds }: { kinds: readonly Plating[] }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const baseUnit = useBaseUnit();
  const move = useGoldMutation("gold.plating.move");
  const [side, setSide] = useState<Side>("sell");
  const [kindId, setKindId] = useState("");
  const [party, setParty] = useState("");
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("");
  const [account, setAccount] = useState("");
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [overLimit, setOverLimit] = useState<string | null>(null);

  const kind = kinds.find((k) => k.id === kindId);
  const listPrice = kind ? (side === "buy" ? kind.cost.minor : kind.price.minor) : null;
  const parsed = toGrams(qty);
  const qtyError = positiveError(parsed, qty);
  // an empty price means the kind's list price
  const priceMinor = price.trim() ? toMinor(price) : listPrice;
  const priced = priceMinor !== null && BigInt(priceMinor) > 0n;
  const missing = t("gold.validation.required");

  const send = (overLimitOk: boolean) => {
    if (move.isPending || parsed === null) return;
    move.mutate(
      {
        side,
        plating_id: kindId,
        qty: parsed,
        party_id: party,
        price_minor: priceMinor ?? undefined,
        account_id: account || undefined,
        note: note.trim() || undefined,
        over_limit_ok: overLimitOk || undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.plating.saved", { number: r.number }), type: "success" });
          setQty("1");
          setPrice("");
          setNote("");
          setTried(false);
        },
        onError: (e) => {
          if (isOverLimit(e)) setOverLimit(errorText(e));
          else toast.add({ title: errorText(e), type: "error" });
        },
      },
    );
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!kindId || !party || qtyError || parsed === null || !priced) return;
    send(false);
  };

  return (
    <>
      <form onSubmit={submit} onKeyDown={walkForm} noValidate className="grid gap-4 md:grid-cols-3">
        <LookupField
          label={t("gold.voucher.kind")}
          value={side}
          onChange={(v) => setSide(v as Side)}
          options={SIDES.map((s) => ({ value: s, label: t(`gold.plating.side.${s}`) }))}
          testId="plating-side"
        />
        <LookupField
          label={t("gold.plating.kind")}
          value={kindId}
          onChange={setKindId}
          options={kinds.filter((k) => !k.hidden).map((k) => ({ value: k.id, label: k.name }))}
          error={tried && !kindId ? missing : null}
          required
          testId="plating-pick"
        />
        <LookupField
          example={t("gold.example.name")}
          label={t("gold.voucher.party")}
          value={party}
          onChange={setParty}
          options={parties}
          error={tried && !party ? missing : null}
          required
          testId="plating-party"
        />
        <QuickParty onCreated={setParty} />
        <TextField
          example={t("gold.example.count")}
          label={t(`gold.plating.qty.${kind?.basis ?? "piece"}`)}
          value={qty}
          onChange={setQty}
          dir="ltr"
          inputMode="decimal"
          error={tried && qtyError ? t(qtyError) : null}
          required
          entry="number"
          testId="plating-qty"
        />
        <TextField
          example={t("gold.example.amount")}
          label={t("gold.plating.unit_price")}
          value={price}
          onChange={setPrice}
          dir="ltr"
          inputMode="decimal"
          hint={listPrice ? g.minor(listPrice) : undefined}
          error={tried && !priced ? t("gold.validation.positive") : null}
          entry="money"
          testId="plating-price"
        />
        <LookupField
          example={t("gold.example.name")}
          label={t("gold.voucher.account")}
          value={account}
          onChange={setAccount}
          options={(accounts.data ?? [])
            .filter((a) => a.balance.unit === baseUnit)
            .map((a) => ({ value: a.id, label: a.name }))}
          testId="plating-account"
          none
        />
        <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
        <div className="flex items-end md:col-start-3">
          <Button type="submit" className="min-h-11 w-full" disabled={move.isPending} data-testid="plating-post">
            <Save aria-hidden />
            {t("gold.common.save")}
          </Button>
        </div>
      </form>
      {overLimit ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : setOverLimit(null))}
          title={t("core.credit.over_title")}
          description={overLimit}
          submitLabel={t("core.credit.post_anyway")}
          pending={move.isPending}
          onSubmit={() => {
            setOverLimit(null);
            send(true);
          }}
          testId="over-limit-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </>
  );
}

/** Add or change a plating kind and its charges. */
function PlatingDialog({ kind, onClose }: { kind: Plating | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.plating.save");
  const [name, setName] = useState(kind?.name ?? "");
  const [basis, setBasis] = useState<Plating["basis"]>(kind?.basis ?? "piece");
  // IQD has no minor digits, so the stored amount is what the user typed
  const [price, setPrice] = useState(kind?.price.minor ?? "");
  const [cost, setCost] = useState(kind?.cost.minor ?? "");
  const [hidden, setHidden] = useState(kind?.hidden ? "yes" : "no");
  const [tried, setTried] = useState(false);

  const priceMinor = toMinor(price.trim() || "0");
  const costMinor = toMinor(cost.trim() || "0");

  const submit = () => {
    setTried(true);
    if (!name.trim() || priceMinor === null || costMinor === null) return;
    save.mutate(
      {
        id: kind?.id,
        name: name.trim(),
        basis,
        price_minor: priceMinor,
        cost_minor: costMinor,
        hidden: hidden === "yes",
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.plating.kind_saved"), type: "success" });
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
      title={kind ? kind.name : t("gold.plating.add")}
      submitLabel={t("gold.common.save")}
      pending={save.isPending}
      onSubmit={submit}
      testId="plating-dialog"
    >
      <TextField
        label={t("gold.plating.name")}
        value={name}
        onChange={setName}
        error={tried && !name.trim() ? t("gold.validation.required") : null}
        required
        autoFocus
        testId="plating-name"
        example={t("gold.example.name")}
      />
      <LookupField
        label={t("gold.plating.basis")}
        value={basis}
        onChange={(v) => setBasis(v as Plating["basis"])}
        options={(["piece", "gram"] as const).map((b) => ({ value: b, label: t(`gold.plating.basis.${b}`) }))}
        testId="plating-basis"
      />
      <TextField
        example={t("gold.example.amount")}
        label={t("gold.plating.price")}
        value={price}
        onChange={setPrice}
        dir="ltr"
        inputMode="decimal"
        error={tried && priceMinor === null ? t("gold.validation.positive") : null}
        entry="money"
        testId="plating-sell"
      />
      <TextField
        example={t("gold.example.amount")}
        label={t("gold.plating.cost")}
        value={cost}
        onChange={setCost}
        dir="ltr"
        inputMode="decimal"
        error={tried && costMinor === null ? t("gold.validation.positive") : null}
        entry="money"
        testId="plating-cost"
      />
      <LookupField
        label={t("gold.coin.visibility")}
        value={hidden}
        onChange={setHidden}
        options={[
          { value: "no", label: t("gold.coin.shown") },
          { value: "yes", label: t("gold.coin.hidden") },
        ]}
      />
    </FormDialog>
  );
}

/** Plating: kinds with their charges, and the documents billed from them. */
export function PlatingScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.plating.list", {});
  const history = useGoldQuery("gold.plating.history", {});
  const voidIt = useGoldMutation("gold.plating.void");
  const [editing, setEditing] = useState<Plating | "new" | null>(null);
  const [voiding, setVoiding] = useState<PlatingDoc | null>(null);
  const [platersOpen, setPlatersOpen] = useState(false);
  useNewKey(() => setEditing("new"), editing === null);

  const money = (v: Plating["price"]) => <span className="tabular-nums">{g.amount(v)}</span>;

  const columns: DataColumn<Plating>[] = [
    {
      id: "name",
      header: t("gold.plating.name"),
      cell: (k) => (
        <span className="font-medium">
          {k.name}
          {k.hidden ? <span className="text-muted-foreground"> ({t("gold.coin.hidden")})</span> : null}
        </span>
      ),
      sortValue: (k) => k.name,
    },
    {
      id: "basis",
      header: t("gold.plating.basis"),
      cell: (k) => t(`gold.plating.basis.${k.basis}`),
      sortValue: (k) => k.basis,
    },
    {
      id: "price",
      header: t("gold.plating.price"),
      cell: (k) => money(k.price),
      sortValue: (k) => Number(k.price.minor),
      align: "end",
    },
    {
      id: "cost",
      header: t("gold.plating.cost"),
      cell: (k) => money(k.cost),
      sortValue: (k) => Number(k.cost.minor),
      align: "end",
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (k) => (
        <Button size="sm" variant="outline" onClick={() => setEditing(k)}>
          <Pencil aria-hidden />
          {t("gold.coin.edit")}
        </Button>
      ),
      align: "end",
    },
  ];

  const docColumns: DataColumn<PlatingDoc>[] = [
    { id: "number", header: t("gold.voucher.number"), cell: (r) => r.number, sortValue: (r) => r.number },
    { id: "date", header: t("gold.voucher.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "side",
      header: t("gold.voucher.kind"),
      cell: (r) => t(`gold.plating.side.${r.side}`),
      sortValue: (r) => r.side,
    },
    { id: "plating", header: t("gold.plating.kind"), cell: (r) => r.plating, sortValue: (r) => r.plating ?? "" },
    { id: "party", header: t("gold.voucher.party"), cell: (r) => r.party ?? "—", sortValue: (r) => r.party ?? "" },
    {
      id: "qty",
      header: t("gold.plating.qty_col"),
      cell: (r) => <span className="tabular-nums">{fmt.number(r.qty)}</span>,
      sortValue: (r) => Number(r.qty),
      align: "end",
    },
    {
      id: "total",
      header: t("gold.voucher.money"),
      cell: (r) => money(r.total),
      sortValue: (r) => Number(r.total.minor),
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
    <Screen
      title={t("gold.plating.title")}
      description={t("gold.plating.description")}
      testId="gold-plating"
      actions={
        <>
          <Button variant="outline" onClick={() => setPlatersOpen(true)} data-testid="plating-platers">
            {t("gold.pgops.plater.title")}
          </Button>
          <Button variant="outline" onClick={() => setEditing("new")} data-testid="plating-add">
            <Plus aria-hidden />
            {t("gold.plating.add")}
          </Button>
        </>
      }
    >
      <PlatingForm kinds={list.data ?? []} />
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-plating-1"
          testId="plating-table"
          caption={t("gold.plating.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(k) => k.id}
          searchText={(k) => k.name}
          emptyText={t("gold.plating.empty")}
        />
      </QueryState>
      <QueryState
        pending={history.isPending}
        error={history.error ? errorText(history.error) : null}
        onRetry={() => history.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-plating-2"
          testId="plating-history"
          caption={t("gold.plating.history")}
          columns={docColumns}
          rows={history.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.plating ?? ""} ${r.party ?? ""}`}
          emptyText={t("gold.plating.history_empty")}
        />
      </QueryState>

      {editing ? <PlatingDialog kind={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      {platersOpen ? <PlatersDialog onClose={() => setPlatersOpen(false)} /> : null}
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
          testId="plating-void-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}
