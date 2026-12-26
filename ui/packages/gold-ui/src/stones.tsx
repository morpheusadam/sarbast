import {
  capQuery,
  type DecStr,
  decMul,
  type IntStr,
  isOverLimit,
  useCoreClient,
  toUserDecimal,
} from "@sarbast/client-core";
import { useBaseUnit } from "./base-unit";
import type { Stone, StoneDoc, StoneSide } from "@sarbast/client-gold";
import { baseUnit, currencyScale, useFormat, useT } from "@sarbast/i18n";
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
import { FormDialog, LookupField, Screen, TextField, useNewKey, walkForm } from "./ui";

type MoveSide = Exclude<StoneSide, "set" | "unset">;
const SIDES: readonly MoveSide[] = ["sell", "buy", "use", "opening"];

/** Minor units back to the text a user would type. */
function typed(minor: string): string {
  const scale = currencyScale(baseUnit());
  if (!scale) return minor;
  const padded = minor.padStart(scale + 1, "0");
  return toUserDecimal(`${padded.slice(0, -scale)}.${padded.slice(-scale)}`);
}

const COLORS = ["white", "green", "red", "blue"] as const;
const CUTS = ["round", "oval", "marquise", "baguette", "princess", "pear"] as const;
const EFFECTS = ["auto", "none", "counts"] as const;

/** One stone document: sale, purchase, use in a piece or opening stock. */
function StoneForm({ stones }: { stones: readonly Stone[] }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const accounts = useQuery(capQuery(useCoreClient(), "core.money.accounts", {}));
  const baseUnit = useBaseUnit();
  const move = useGoldMutation("gold.stone.move");
  const [side, setSide] = useState<MoveSide>("sell");
  const [stoneId, setStoneId] = useState("");
  const [party, setParty] = useState("");
  const [carats, setCarats] = useState("");
  const [price, setPrice] = useState("");
  const [account, setAccount] = useState("");
  const [note, setNote] = useState("");
  const [count, setCount] = useState("");
  const [size, setSize] = useState("");
  const [color, setColor] = useState("");
  const [cutKind, setCutKind] = useState("");
  const [effect, setEffect] = useState("auto");
  const [fee, setFee] = useState("");
  const [tried, setTried] = useState(false);
  const [overLimit, setOverLimit] = useState<string | null>(null);

  const trade = side === "buy" || side === "sell";
  const stone = stones.find((s) => s.id === stoneId);
  const listPrice = stone ? (side === "buy" ? stone.buy.minor : stone.sell.minor) : null;
  const parsed = toGrams(carats);
  const caratsError = positiveError(parsed, carats);
  // an empty price means the kind's list price
  const priceMinor: IntStr | null = price.trim() ? toMinor(price) : listPrice;
  const priced = !trade || (priceMinor !== null && BigInt(priceMinor) > 0n);
  const missing = t("gold.validation.required");
  const countOk = !count.trim() || /^\d{1,6}$/.test(count.trim());
  const feeMinor = fee.trim() ? toMinor(fee) : null;
  const feeOk = !fee.trim() || (feeMinor !== null && !feeMinor.startsWith("-"));

  const send = (overLimitOk: boolean) => {
    if (move.isPending || parsed === null) return;
    move.mutate(
      {
        side,
        stone_id: stoneId,
        carats: parsed,
        party_id: trade ? party : undefined,
        price_minor: trade ? (priceMinor ?? undefined) : undefined,
        account_id: trade && account ? account : undefined,
        note: note.trim() || undefined,
        count: count.trim() ? Number(count.trim()) : undefined,
        size: size.trim() || undefined,
        color: color || undefined,
        cut: cutKind || undefined,
        weight_effect: effect === "auto" ? undefined : (effect as "none" | "counts"),
        setting_fee_minor: feeMinor && feeMinor !== "0" ? feeMinor : undefined,
        over_limit_ok: overLimitOk || undefined,
      },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.stone.saved", { number: r.number }), type: "success" });
          setCarats("");
          setPrice("");
          setNote("");
          setCount("");
          setSize("");
          setColor("");
          setCutKind("");
          setEffect("auto");
          setFee("");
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
    if (!stoneId || (trade && !party) || caratsError || parsed === null || !priced || !countOk || !feeOk) return;
    send(false);
  };

  return (
    <>
      <form onSubmit={submit} onKeyDown={walkForm} noValidate className="grid gap-4 md:grid-cols-3">
        <LookupField
          label={t("gold.voucher.kind")}
          value={side}
          onChange={(v) => setSide(v as MoveSide)}
          options={SIDES.map((s) => ({ value: s, label: t(`gold.stone.side.${s}`) }))}
          testId="stone-side"
        />
        <LookupField
          label={t("gold.stone.kind")}
          value={stoneId}
          onChange={setStoneId}
          options={stones.filter((s) => !s.hidden).map((s) => ({ value: s.id, label: s.name }))}
          error={tried && !stoneId ? missing : null}
          required
          testId="stone-pick"
        />
        {trade ? (
          <>
            <LookupField
              example={t("gold.example.name")}
              label={t("gold.voucher.party")}
              value={party}
              onChange={setParty}
              options={parties}
              error={tried && !party ? missing : null}
              required
              testId="stone-party"
            />
            <QuickParty onCreated={setParty} />
          </>
        ) : null}
        <TextField
          label={t("gold.stone.carats")}
          value={carats}
          onChange={setCarats}
          dir="ltr"
          inputMode="decimal"
          error={tried && caratsError ? t(caratsError) : null}
          required
          testId="stone-carats"
          entry="weight"
          example={t("gold.example.weight")}
        />
        {trade ? (
          <>
            <TextField
              label={t("gold.stone.price")}
              value={price}
              onChange={setPrice}
              dir="ltr"
              inputMode="decimal"
              hint={listPrice ? g.minor(listPrice) : undefined}
              error={tried && !priced ? t("gold.validation.positive") : null}
              testId="stone-price"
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
              testId="stone-account"
              none
            />
          </>
        ) : null}
        <div className="grid gap-4 md:col-span-3 md:grid-cols-3" data-testid="stone-details">
          <TextField
            label={t("gold.pmast.reg.count")}
            value={count}
            onChange={setCount}
            dir="ltr"
            inputMode="decimal"
            error={tried && !countOk ? t("gold.validation.number") : null}
            testId="stone-count"
            entry="number"
            example={t("gold.example.count")}
          />
          <TextField
            example={t("gold.example.code")}
            label={t("gold.pmast.reg.size")}
            value={size}
            onChange={setSize}
            dir="ltr"
            testId="stone-size"
          />
          <LookupField
            label={t("gold.pmast.reg.color")}
            value={color}
            onChange={setColor}
            options={COLORS.map((c) => ({ value: c, label: t(`gold.pmast.reg.color.${c}`) }))}
            testId="stone-color"
            none
          />
          <LookupField
            label={t("gold.pmast.reg.cut")}
            value={cutKind}
            onChange={setCutKind}
            options={CUTS.map((c) => ({ value: c, label: t(`gold.pmast.reg.cut.${c}`) }))}
            testId="stone-cut"
            none
          />
          <LookupField
            label={t("gold.pmast.reg.effect")}
            value={effect}
            onChange={setEffect}
            options={EFFECTS.map((c) => ({ value: c, label: t(`gold.pmast.reg.effect.${c}`) }))}
            testId="stone-effect"
          />
          <TextField
            label={t("gold.pmast.reg.setting_fee")}
            value={fee}
            onChange={setFee}
            dir="ltr"
            inputMode="decimal"
            error={tried && !feeOk ? t("gold.validation.positive") : null}
            testId="stone-fee"
            entry="money"
            example={t("gold.example.amount")}
          />
        </div>
        <TextField label={t("gold.voucher.note")} value={note} onChange={setNote} example={t("gold.example.note")} />
        <div className="flex items-end md:col-start-3">
          <Button type="submit" className="min-h-11 w-full" disabled={move.isPending} data-testid="stone-post">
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

/** Add or change a stone kind and its prices per carat. */
function StoneDialog({ stone, onClose }: { stone: Stone | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.stone.save");
  const [name, setName] = useState(stone?.name ?? "");
  const [nameEn, setNameEn] = useState(stone?.name_en ?? "");
  const [cut, setCut] = useState(stone?.cut ?? "");
  const [currency, setCurrency] = useState(stone?.currency ?? "");
  const currencies = useQuery(capQuery(useCoreClient(), "core.currency.list", {}));
  const [buy, setBuy] = useState(stone ? typed(stone.buy.minor) : "");
  const [sell, setSell] = useState(stone ? typed(stone.sell.minor) : "");
  const [hidden, setHidden] = useState(stone?.hidden ? "yes" : "no");
  const [tried, setTried] = useState(false);

  const buyMinor = toMinor(buy.trim() || "0");
  const sellMinor = toMinor(sell.trim() || "0");

  const submit = () => {
    setTried(true);
    if (!name.trim() || buyMinor === null || sellMinor === null) return;
    save.mutate(
      {
        id: stone?.id,
        name: name.trim(),
        name_en: nameEn.trim(),
        cut: cut.trim(),
        currency: currency || undefined,
        buy_minor: buyMinor,
        sell_minor: sellMinor,
        hidden: hidden === "yes",
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.stone.kind_saved"), type: "success" });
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
      title={stone ? stone.name : t("gold.stone.add")}
      submitLabel={t("gold.pmast.save_f6")}
      pending={save.isPending}
      onSubmit={submit}
      testId="stone-dialog"
    >
      <TextField
        label={t("gold.stone.name")}
        value={name}
        onChange={setName}
        error={tried && !name.trim() ? t("gold.validation.required") : null}
        required
        autoFocus
        testId="stone-name"
        example={t("gold.example.name")}
      />
      <TextField
        label={t("gold.stone.name_en")}
        value={nameEn}
        onChange={setNameEn}
        dir="ltr"
        example={t("gold.example.name")}
      />
      <TextField example={t("gold.example.code")} label={t("gold.stone.cut")} value={cut} onChange={setCut} />
      <LookupField
        example={t("gold.example.currency")}
        label={t("gold.pmast.stone.currency")}
        value={currency}
        onChange={setCurrency}
        options={(currencies.data ?? [])
          .filter((c) => c.active && !c.base)
          .map((c) => ({ value: c.code, label: `${c.name} (${c.code})` }))}
        testId="stone-currency"
        none
      />
      <TextField
        label={t("gold.stone.buy_price")}
        value={buy}
        onChange={setBuy}
        dir="ltr"
        inputMode="decimal"
        error={tried && buyMinor === null ? t("gold.validation.positive") : null}
        testId="stone-buy"
        entry="money"
        example={t("gold.example.amount")}
      />
      <TextField
        label={t("gold.stone.sell_price")}
        value={sell}
        onChange={setSell}
        dir="ltr"
        inputMode="decimal"
        error={tried && sellMinor === null ? t("gold.validation.positive") : null}
        testId="stone-sell"
        entry="money"
        example={t("gold.example.amount")}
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

/** Loose stones: kinds with prices and stock, documents weighed in carats. */
export function StonesScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.stone.list", {});
  const history = useGoldQuery("gold.stone.history", {});
  const voidIt = useGoldMutation("gold.stone.void");
  const [editing, setEditing] = useState<Stone | "new" | null>(null);
  const [voiding, setVoiding] = useState<StoneDoc | null>(null);
  useNewKey(() => setEditing("new"), editing === null);

  const ct = (v: DecStr) => <span className="tabular-nums">{fmt.number(v)}</span>;

  const columns: DataColumn<Stone>[] = [
    {
      id: "name",
      header: t("gold.stone.name"),
      cell: (s) => (
        <span className="font-medium">
          {s.name}
          {s.hidden ? <span className="text-muted-foreground"> ({t("gold.coin.hidden")})</span> : null}
        </span>
      ),
      sortValue: (s) => s.name,
    },
    { id: "cut", header: t("gold.stone.cut"), cell: (s) => s.cut || "—", sortValue: (s) => s.cut },
    {
      id: "buy",
      header: t("gold.stone.buy_price"),
      cell: (s) => <span className="tabular-nums">{g.amount(s.buy)}</span>,
      sortValue: (s) => Number(s.buy.minor),
      align: "end",
    },
    {
      id: "sell",
      header: t("gold.stone.sell_price"),
      cell: (s) => <span className="tabular-nums">{g.amount(s.sell)}</span>,
      sortValue: (s) => Number(s.sell.minor),
      align: "end",
    },
    {
      id: "stock",
      header: t("gold.stone.stock"),
      cell: (s) => ct(s.stock),
      sortValue: (s) => Number(s.stock),
      align: "end",
    },
    {
      id: "grams",
      header: t("gold.tags.weight"),
      // one carat is 0.2 g
      cell: (s) => <span className="tabular-nums">{g.grams(decMul(s.stock, "0.2", 3))}</span>,
      sortValue: (s) => Number(s.stock),
      align: "end",
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (s) => (
        <Button size="sm" variant="outline" onClick={() => setEditing(s)}>
          <Pencil aria-hidden />
          {t("gold.coin.edit")}
        </Button>
      ),
      align: "end",
    },
  ];

  const docColumns: DataColumn<StoneDoc>[] = [
    { id: "number", header: t("gold.voucher.number"), cell: (r) => r.number, sortValue: (r) => r.number },
    { id: "date", header: t("gold.voucher.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "side",
      header: t("gold.voucher.kind"),
      cell: (r) => t(`gold.stone.side.${r.side}`),
      sortValue: (r) => r.side,
    },
    { id: "stone", header: t("gold.stone.kind"), cell: (r) => r.stone, sortValue: (r) => r.stone ?? "" },
    { id: "party", header: t("gold.voucher.party"), cell: (r) => r.party ?? "—", sortValue: (r) => r.party ?? "" },
    {
      id: "carats",
      header: t("gold.stone.carats"),
      cell: (r) => ct(r.carats),
      sortValue: (r) => Number(r.carats),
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
        ) : r.side === "unset" ? null : (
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
      title={t("gold.stone.title")}
      description={t("gold.stone.description")}
      testId="gold-stones"
      actions={
        <Button variant="outline" onClick={() => setEditing("new")} data-testid="stone-add">
          <Plus aria-hidden />
          {t("gold.stone.add")}
        </Button>
      }
    >
      <StoneForm stones={list.data ?? []} />
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-stones-1"
          testId="stone-table"
          caption={t("gold.stone.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(s) => s.id}
          searchText={(s) => `${s.name} ${s.name_en} ${s.cut}`}
          emptyText={t("gold.stone.empty")}
        />
      </QueryState>
      <QueryState
        pending={history.isPending}
        error={history.error ? errorText(history.error) : null}
        onRetry={() => history.refetch()}
        rows={4}
      >
        <DataTable
          viewKey="gold-stones-2"
          testId="stone-history"
          caption={t("gold.stone.history")}
          columns={docColumns}
          rows={history.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.stone ?? ""} ${r.party ?? ""}`}
          emptyText={t("gold.stone.history_empty")}
        />
      </QueryState>

      {editing ? <StoneDialog stone={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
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
          testId="stone-void-dialog"
        >
          {null}
        </FormDialog>
      ) : null}
    </Screen>
  );
}
