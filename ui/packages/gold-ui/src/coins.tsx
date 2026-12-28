import {
  capQuery,
  type DecStr,
  decCmp,
  decStr,
  type IntStr,
  intStr,
  isOverLimit,
  useCoreClient,
  toUserDecimal,
} from "@sarbast/client-core";
import { useBaseUnit } from "./base-unit";
import type { Coin, CoinDoc, CoinKind, CoinMetal, CoinSide, CoinType } from "@sarbast/client-gold";
import { baseUnit, currencyScale, useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, StatusChip, useToast, useWorkingDate } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Ban, Pencil, Plus, Save } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  workingDay,
  coinCount,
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
import { FormDialog, LookupField, Screen, TextField, useNewKey, walkForm } from "./ui";

const SIDES: readonly CoinSide[] = ["sell", "buy", "receive", "deliver", "opening"];

/** Minor units back to the text a user would type. */
export function typed(minor: string): string {
  const scale = currencyScale(baseUnit());
  if (!scale) return minor;
  const padded = minor.padStart(scale + 1, "0");
  return toUserDecimal(`${padded.slice(0, -scale)}.${padded.slice(-scale)}`);
}

/** One coin document: sale, purchase, safekeeping, hand over or opening count. */
function CoinForm({ coins }: { coins: readonly Coin[] }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const baseUnit = useBaseUnit();
  const move = useGoldMutation("gold.coin.move");
  const [side, setSide] = useState<CoinSide>("sell");
  const [coinId, setCoinId] = useState("");
  const [party, setParty] = useState("");
  const [count, setCount] = useState("1");
  const [price, setPrice] = useState("");
  const [account, setAccount] = useState("");
  const [account2, setAccount2] = useState("");
  const [amount2, setAmount2] = useState("");
  const [byCheque, setByCheque] = useState(false);
  const [chequeNo, setChequeNo] = useState("");
  const [chequeDue, setChequeDue] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(() => workingDay());
  // MB-6: follow the session working date when it changes while this form is open.
  const sessionDate = useWorkingDate();
  const [seenDate, setSeenDate] = useState(sessionDate);
  if (seenDate !== sessionDate) {
    setSeenDate(sessionDate);
    setDate(workingDay());
  }
  const [tried, setTried] = useState(false);
  const [overLimit, setOverLimit] = useState<string | null>(null);

  const trade = side === "buy" || side === "sell";
  const coin = coins.find((c) => c.id === coinId);
  const listPrice = coin ? (side === "buy" ? coin.buy.minor : coin.sell.minor) : null;
  const qty = coinCount(count);
  // an empty price means the coin's list price
  const priceMinor: IntStr | null = price.trim() ? toMinor(price) : listPrice;
  const total = priceMinor !== null && qty > 0 ? BigInt(priceMinor) * BigInt(qty) : null;
  const part2 = amount2.trim() ? toMinor(amount2) : null;
  const split = trade && !!account && !!account2 && part2 !== null && BigInt(part2) > 0n;
  const splitBad = split && (total === null || BigInt(part2 as string) > total);
  const priced = !trade || (priceMinor !== null && BigInt(priceMinor) > 0n);
  const missing = t("gold.validation.required");

  const send = (overLimitOk: boolean) => {
    if (move.isPending) return;
    move.mutate(
      {
        side,
        coin_id: coinId,
        qty,
        party_id: side === "opening" ? undefined : party,
        price_minor: trade || (side === "opening" && price.trim()) ? (priceMinor ?? undefined) : undefined,
        account_id: trade && account && !split ? account : undefined,
        payments:
          split && total !== null
            ? [
                { account_id: account, amount_minor: intStr(String(total - BigInt(part2 as string))) },
                {
                  account_id: account2,
                  amount_minor: part2 as IntStr,
                  ...(byCheque
                    ? {
                        method: "cheque" as const,
                        cheque_number: chequeNo.trim() || undefined,
                        cheque_due_date: chequeDue.trim() || undefined,
                      }
                    : {}),
                },
              ]
            : undefined,
        date: date || undefined,
        note: note.trim() || undefined,
        over_limit_ok: overLimitOk || undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.coin.saved", { number: r.number }), type: "success" });
          setCount("1");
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
    if (!coinId || (side !== "opening" && !party) || qty <= 0 || !priced || splitBad) return;
    send(false);
  };

  return (
    <>
      <form onSubmit={submit} onKeyDown={walkForm} noValidate className="grid gap-4 md:grid-cols-3">
        <LookupField
          label={t("gold.voucher.kind")}
          value={side}
          onChange={(v) => setSide(v as CoinSide)}
          options={SIDES.map((s) => ({ value: s, label: t(`gold.coin.side.${s}`) }))}
          testId="coin-side"
        />
        <LookupField
          example={t("gold.example.item")}
          label={t("gold.coin.coin")}
          value={coinId}
          onChange={setCoinId}
          options={coins.filter((c) => !c.hidden).map((c) => ({ value: c.id, label: c.name }))}
          error={tried && !coinId ? missing : null}
          required
          testId="coin-pick"
        />
        {side === "opening" ? null : (
          <>
            <LookupField
              example={t("gold.example.name")}
              label={t("gold.voucher.party")}
              value={party}
              onChange={setParty}
              options={parties}
              error={tried && !party ? missing : null}
              required
              testId="coin-party"
            />
            <QuickParty onCreated={setParty} />
          </>
        )}
        <TextField
          example={t("gold.example.count")}
          label={t("gold.coin.count")}
          value={count}
          onChange={setCount}
          dir="ltr"
          inputMode="decimal"
          error={tried && qty <= 0 ? t("gold.validation.positive") : null}
          required
          entry="number"
          testId="coin-count"
        />
        {trade ? (
          <>
            <TextField
              example={t("gold.example.amount")}
              label={t("gold.coin.price")}
              value={price}
              onChange={setPrice}
              dir="ltr"
              inputMode="decimal"
              hint={
                total !== null
                  ? `${t("gold.coin.total")}: ${g.minor(intStr(String(total)))}`
                  : listPrice
                    ? g.minor(listPrice)
                    : undefined
              }
              error={tried && !priced ? t("gold.validation.positive") : null}
              entry="money"
              testId="coin-price"
            />
            <LookupField
              example={t("gold.example.name")}
              label={t("gold.voucher.account")}
              value={account}
              onChange={setAccount}
              options={(accounts.data ?? [])
                .filter((a) => a.balance.unit === baseUnit)
                .map((a) => ({ value: a.id, label: a.name }))}
              testId="coin-account"
              none
            />
            <LookupField
              example={t("gold.example.name")}
              label={t("gold.coin.account2")}
              value={account2}
              onChange={setAccount2}
              options={(accounts.data ?? [])
                .filter((a) => a.balance.unit === baseUnit && a.id !== account)
                .map((a) => ({ value: a.id, label: a.name }))}
              testId="coin-account2"
              none
            />
            <TextField
              example={t("gold.example.amount")}
              label={t("gold.coin.amount2")}
              value={amount2}
              onChange={setAmount2}
              dir="ltr"
              inputMode="decimal"
              error={tried && splitBad ? t("gold.coin.overpaid") : null}
              entry="money"
              testId="coin-amount2"
            />
            <LookupField
              label={t("gold.coin.method2")}
              value={byCheque ? "cheque" : "box"}
              onChange={(v) => setByCheque(v === "cheque")}
              options={[
                { value: "box", label: t("gold.coin.method2_box") },
                { value: "cheque", label: t("gold.coin.method2_cheque") },
              ]}
              testId="coin-method2"
            />
            {byCheque ? (
              <>
                <TextField
                  label={t("gold.coin.cheque_number")}
                  value={chequeNo}
                  onChange={setChequeNo}
                  dir="ltr"
                  testId="coin-cheque-number"
                  example={t("gold.example.ref")}
                />
                <TextField
                  label={t("gold.coin.cheque_due")}
                  value={chequeDue}
                  onChange={setChequeDue}
                  dir="ltr"
                  testId="coin-cheque-due"
                  example={t("gold.example.ref")}
                />
              </>
            ) : null}
          </>
        ) : side === "opening" ? (
          <TextField
            example={t("gold.example.amount")}
            label={t("gold.coin.opening_cost")}
            value={price}
            onChange={setPrice}
            dir="ltr"
            inputMode="decimal"
            entry="money"
            testId="coin-price"
          />
        ) : null}
        <TextField label={t("gold.voucher.date")} type="date" value={date} onChange={setDate} />
        <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
        <div className="flex items-end md:col-start-3">
          <Button type="submit" className="min-h-11 w-full" disabled={move.isPending} data-testid="coin-post">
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

const COIN_METALS = ["gold", "platinum", "silver"] as const;
const COIN_KINDS = ["coin", "bar"] as const;
const COIN_TYPES = ["full_old", "full_new", "half", "quarter", "gram"] as const;

/** Add or change a coin or bar and its prices. */
function CoinDialog({ coin, onClose }: { coin: Coin | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.coin.save");
  const [name, setName] = useState(coin?.name ?? "");
  const [weight, setWeight] = useState<string>(toUserDecimal(coin?.weight ?? ""));
  const [purity, setPurity] = useState<string>(toUserDecimal(coin?.purity ?? "900"));
  const [buy, setBuy] = useState(coin ? typed(coin.buy.minor) : "");
  const [sell, setSell] = useState(coin ? typed(coin.sell.minor) : "");
  const [hidden, setHidden] = useState(coin?.hidden ? "yes" : "no");
  const [metal, setMetal] = useState<string>(coin?.metal ?? "gold");
  const [kind, setKind] = useState<string>(coin?.kind ?? "coin");
  const [coinType, setCoinType] = useState<string>(coin?.coin_type ?? "");
  const [hideSplit, setHideSplit] = useState(coin?.hide_in_split ? "yes" : "no");
  const [tried, setTried] = useState(false);

  const grams = toGrams(weight);
  const parsed = toGrams(purity);
  const fine: DecStr | null =
    parsed !== null && decCmp(parsed, "0") > 0 && decCmp(parsed, "1000") <= 0 ? decStr(parsed) : null;
  const buyMinor = buy.trim() ? toMinor(buy) : toMinor("0");
  const sellMinor = sell.trim() ? toMinor(sell) : toMinor("0");
  const weightError = positiveError(grams, weight);

  const submit = () => {
    setTried(true);
    if (!name.trim() || !grams || weightError || !fine || !buyMinor || !sellMinor) return;
    save.mutate(
      {
        id: coin?.id,
        name: name.trim(),
        weight: grams,
        purity: fine,
        buy_minor: buyMinor,
        sell_minor: sellMinor,
        hidden: hidden === "yes",
        metal: metal as CoinMetal,
        kind: kind as CoinKind,
        coin_type: coinType as CoinType,
        hide_in_split: hideSplit === "yes",
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.coin.item_saved"), type: "success" });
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
      title={t(coin ? "gold.coin.edit" : "gold.coin.add")}
      submitLabel={t("gold.pmast.save_f6")}
      pending={save.isPending}
      onSubmit={submit}
      testId="coin-dialog"
    >
      <p className="text-small text-muted-foreground">{t("gold.pmast.coin.note")}</p>
      <TextField
        label={t("gold.coin.name")}
        value={name}
        onChange={setName}
        error={tried && !name.trim() ? t("gold.validation.required") : null}
        required
        autoFocus
        testId="coin-name"
        example={t("gold.example.name")}
      />
      <TextField
        example={t("gold.example.weight")}
        label={t("gold.tags.weight")}
        weigh
        value={weight}
        onChange={setWeight}
        dir="ltr"
        inputMode="decimal"
        error={tried && weightError ? t(weightError) : null}
        required
        entry="weight"
        testId="coin-weight"
      />
      <TextField
        example={t("gold.example.ayar")}
        label={t("gold.coin.purity")}
        value={purity}
        onChange={setPurity}
        dir="ltr"
        inputMode="decimal"
        error={tried && !fine ? t("gold.error.assay.purity") : null}
        required
        entry="ayar"
        testId="coin-purity"
      />
      <TextField
        example={t("gold.example.amount")}
        label={t("gold.coin.buy_price")}
        value={buy}
        onChange={setBuy}
        dir="ltr"
        inputMode="decimal"
        error={tried && !buyMinor ? t("gold.validation.positive") : null}
        entry="money"
        testId="coin-buy"
      />
      <TextField
        example={t("gold.example.amount")}
        label={t("gold.coin.sell_price")}
        value={sell}
        onChange={setSell}
        dir="ltr"
        inputMode="decimal"
        error={tried && !sellMinor ? t("gold.validation.positive") : null}
        entry="money"
        testId="coin-sell"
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
      <LookupField
        label={t("gold.pmast.coin.metal")}
        value={metal}
        onChange={setMetal}
        options={COIN_METALS.map((m) => ({ value: m, label: t(`gold.pmast.coin.metal.${m}`) }))}
        testId="coin-metal"
      />
      <LookupField
        label={t("gold.pmast.coin.kind")}
        value={kind}
        onChange={setKind}
        options={COIN_KINDS.map((m) => ({ value: m, label: t(`gold.pmast.coin.kind.${m}`) }))}
        testId="coin-kind"
      />
      <LookupField
        label={t("gold.pmast.coin.type")}
        value={coinType}
        onChange={setCoinType}
        options={COIN_TYPES.map((m) => ({ value: m, label: t(`gold.pmast.coin.type.${m}`) }))}
        testId="coin-type"
        none
      />
      <LookupField
        label={t("gold.pmast.coin.hide_in_split")}
        value={hideSplit}
        onChange={setHideSplit}
        options={[
          { value: "no", label: t("gold.sheet.no") },
          { value: "yes", label: t("gold.sheet.yes") },
        ]}
        testId="coin-hide-split"
      />
    </FormDialog>
  );
}

/** Coins and bars: catalogue with prices and stock, documents counted by number. */
export function CoinsScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.coin.list", {});
  const history = useGoldQuery("gold.coin.history", {});
  const voidIt = useGoldMutation("gold.coin.void");
  const [editing, setEditing] = useState<Coin | "new" | null>(null);
  const [voiding, setVoiding] = useState<CoinDoc | null>(null);
  useNewKey(() => setEditing("new"), editing === null);

  const num = (n: number) => <span className="tabular-nums">{fmt.number(String(n))}</span>;
  const holdersText = (c: Coin) =>
    c.holders
      .map((h) =>
        t(h.count > 0 ? "gold.coin.owes" : "gold.coin.held", {
          party: h.party ?? "",
          count: fmt.number(String(Math.abs(h.count))),
        }),
      )
      .join(" · ");

  const columns: DataColumn<Coin>[] = [
    {
      id: "name",
      header: t("gold.coin.name"),
      cell: (c) => (
        <span className="font-medium">
          {c.name}
          {c.hidden ? <span className="text-muted-foreground"> ({t("gold.coin.hidden")})</span> : null}
        </span>
      ),
      sortValue: (c) => c.name,
    },
    {
      id: "weight",
      header: t("gold.tags.weight"),
      cell: (c) => <span className="tabular-nums">{g.grams(c.weight)}</span>,
      sortValue: (c) => Number(c.weight),
      align: "end",
    },
    {
      id: "purity",
      header: t("gold.coin.purity"),
      cell: (c) => <span className="tabular-nums">{fmt.number(c.purity)}</span>,
      sortValue: (c) => Number(c.purity),
      align: "end",
    },
    {
      id: "buy",
      header: t("gold.coin.buy_price"),
      cell: (c) => <span className="tabular-nums">{g.amount(c.buy)}</span>,
      sortValue: (c) => Number(c.buy.minor),
      align: "end",
    },
    {
      id: "sell",
      header: t("gold.coin.sell_price"),
      cell: (c) => <span className="tabular-nums">{g.amount(c.sell)}</span>,
      sortValue: (c) => Number(c.sell.minor),
      align: "end",
    },
    {
      id: "stock",
      header: t("gold.coin.stock"),
      cell: (c) => num(c.stock),
      sortValue: (c) => c.stock,
      align: "end",
    },
    {
      id: "unit_cost",
      header: t("gold.coin.unit_cost"),
      cell: (c) => (c.unit_cost ? g.minor(c.unit_cost.minor) : "-"),
    },
    {
      id: "stock_value",
      header: t("gold.coin.stock_value"),
      cell: (c) => (c.stock_value ? g.minor(c.stock_value.minor) : "-"),
    },
    {
      id: "holders",
      header: t("gold.coin.holders"),
      cell: (c) => holdersText(c) || "—",
      sortValue: holdersText,
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (c) => (
        <Button size="sm" variant="outline" onClick={() => setEditing(c)}>
          <Pencil aria-hidden />
          {t("gold.coin.edit")}
        </Button>
      ),
      align: "end",
    },
  ];

  const docColumns: DataColumn<CoinDoc>[] = [
    {
      id: "number",
      header: t("gold.voucher.number"),
      cell: (r) => r.number,
      sortValue: (r) => r.number,
    },
    {
      id: "date",
      header: t("gold.voucher.date"),
      cell: (r) => fmt.date(r.date),
      sortValue: (r) => r.date,
    },
    {
      id: "side",
      header: t("gold.voucher.kind"),
      cell: (r) => t(`gold.coin.side.${r.side}`),
      sortValue: (r) => r.side,
    },
    {
      id: "coin",
      header: t("gold.coin.coin"),
      cell: (r) => r.coin,
      sortValue: (r) => r.coin ?? "",
    },
    {
      id: "party",
      header: t("gold.voucher.party"),
      cell: (r) => r.party ?? "—",
      sortValue: (r) => r.party ?? "",
    },
    {
      id: "count",
      header: t("gold.coin.count"),
      cell: (r) => num(r.count),
      sortValue: (r) => r.count,
      align: "end",
    },
    {
      id: "total",
      header: t("gold.voucher.money"),
      cell: (r) => <span className="tabular-nums">{r.total.minor === "0" ? "—" : g.amount(r.total)}</span>,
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
      title={t("gold.coin.title")}
      description={t("gold.coin.description")}
      testId="gold-coins"
      actions={
        <Button variant="outline" onClick={() => setEditing("new")} data-testid="coin-add">
          <Plus aria-hidden />
          {t("gold.coin.add")}
        </Button>
      }
    >
      <CoinForm coins={list.data ?? []} />
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-coins-1"
          testId="coin-table"
          caption={t("gold.coin.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(c) => c.id}
          searchText={(c) => `${c.name} ${holdersText(c)}`}
          emptyText={t("gold.coin.empty")}
        />
      </QueryState>
      <QueryState
        pending={history.isPending}
        error={history.error ? errorText(history.error) : null}
        onRetry={() => history.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-coins-2"
          testId="coin-history"
          caption={t("gold.coin.history")}
          columns={docColumns}
          rows={history.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.coin ?? ""} ${r.party ?? ""}`}
          emptyText={t("gold.coin.history_empty")}
        />
      </QueryState>

      {editing ? <CoinDialog coin={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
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
          testId="coin-void-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}
