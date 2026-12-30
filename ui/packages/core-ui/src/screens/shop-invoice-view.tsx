import {
  type ChequeStatus,
  type Invoice,
  type InvoicePayment,
  intStr,
  isoDate,
  isOverLimit,
} from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, StatusChip, useToast } from "@sarbast/ui-kit";
import { Share2 } from "lucide-react";
import { useId, useState } from "react";
import { FxRateBlock, type FxState, NO_FX } from "../fx";
import { addDaysIso, useCoreMutation, useCoreQuery, useErrorText, useMoney, useQuotedRates, workingDate } from "../lib";
import { PartyField } from "../party-field";
import { FormDialog, Panel, TextField } from "../ui";
import { WALK_IN } from "./shop-invoice";
import { useSeesCost } from "./staff";
import {
  type SettleMode,
  ShopSettle,
  shopTender,
  type ShopTender,
  sumTenders,
  tenderInput,
  useTenderRates,
} from "./shop-settle";

/** A quotation becomes a sale (or a kept purchase a purchase) in one step: who, which day, how it is paid. */
export function ShopFinalize({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const formId = useId();
  const sale = invoice.kind === "sale";
  const home = baseUnit();
  const docUnit = invoice.owed_unit ?? home;
  const total = BigInt((invoice.owed_unit ? invoice.doc_total?.minor : undefined) ?? invoice.total.minor);
  const accounts = useCoreQuery("core.money.accounts", {}).data ?? [];
  const parties = useCoreQuery("core.party.list", { kind: "all" }).data ?? [];
  const convert = useCoreMutation("core.invoice.convert");
  const [date, setDate] = useState<string>(() => workingDate());
  const [due, setDue] = useState("");
  /** A rate typed or fetched here; without one, the quotation's on its own day, else the sale day's. */
  const [fx, setFx] = useState<FxState>(NO_FX);
  const [partyId, setPartyId] = useState("");
  const [mode, setMode] = useState<SettleMode>("full");
  const [tenders, setTenders] = useState<ShopTender[]>(() => [shopTender(1, null)]);
  const [tried, setTried] = useState(false);
  const walkIn = parties.find((p) => p.id === invoice.party_id)?.code === WALK_IN;
  const named = !walkIn || !!partyId;
  const foreign = [docUnit, ...accounts.map((a) => a.balance.unit)].filter((u) => u !== home);
  const quoted = useQuotedRates(foreign, isoDate(date)).rows;
  const docFx: FxState = fx.rate
    ? fx
    : invoice.owed_unit && invoice.rate && date === invoice.date
      ? { rate: invoice.rate, source: invoice.rate_source ?? "manual", at: invoice.rate_at ?? "" }
      : NO_FX;
  const rateOf = (unit: string) =>
    (unit === docUnit && docFx.rate) || (quoted.find((r) => r.code === unit)?.rate ?? "");
  const tenderRate = useTenderRates(tenders, foreign, rateOf);
  const payMode: SettleMode = named ? mode : "full";
  const sums = payMode === "none" ? [] : sumTenders(tenders, total, accounts, docUnit, tenderRate);
  const open = total - sums.reduce((a, s) => a + s.covers, 0n);
  const over = isOverLimit(convert.error);
  // a day agreed on the quotation stands; else a month on while something stays owed
  const later = invoice.due_date > invoice.date && invoice.due_date >= date ? invoice.due_date : addDaysIso(date, 30);
  const dueText = due || (open > 0n ? later : date);

  const submit = () => {
    setTried(true);
    if (open < 0n) return;
    const payments = tenderInput(sums, docUnit, docFx, tenderRate);
    convert.mutate(
      {
        id: invoice.id,
        date: isoDate(date),
        due_date: isoDate(open > 0n && dueText > date ? dueText : date),
        ...(invoice.owed_unit && fx.rate
          ? { rate: fx.rate, rate_source: fx.source || "manual", ...(fx.at ? { rate_at: fx.at } : {}) }
          : {}),
        ...(partyId ? { party_id: partyId } : {}),
        ...(payments.length ? { payments } : {}),
        ...(over ? { over_limit_ok: true } : {}),
      },
      {
        onSuccess: (done) => {
          toast.add({ title: t("core.invoice.posted_toast", { number: done.number }), type: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t(sale ? "core.shop.turn_into_sale" : "core.invoice.make_final")}
      description={t("core.shop.turn_body")}
      submitLabel={t(sale ? "core.shop.turn_into_sale" : "core.invoice.make_final")}
      pending={convert.isPending}
      onSubmit={submit}
      testId="shop-finalize"
    >
      <TextField
        label={t("core.invoice.date")}
        type="date"
        value={date}
        onChange={(v) => {
          setDate(v);
          setFx(NO_FX);
        }}
        required
        testId="finalize-date"
      />
      {invoice.owed_unit ? (
        <FxRateBlock unit={docUnit} date={isoDate(date)} amount="1" value={docFx} onChange={setFx} />
      ) : null}
      {walkIn ? (
        <PartyField
          id={`${formId}-party`}
          label={t(sale ? "core.invoice.customer" : "core.invoice.supplier")}
          placeholder={t("core.shop.unnamed")}
          filter={{ kind: sale ? "customer" : "supplier" }}
          value={partyId}
          onSelect={setPartyId}
          testId="finalize-party"
        />
      ) : null}
      <ShopSettle
        sale={sale}
        named={named}
        mode={payMode}
        onMode={(m) => {
          setMode(m);
          setTenders([shopTender(1, m === "part" ? "" : null)]);
        }}
        rows={tenders}
        onRows={setTenders}
        sums={sums}
        accounts={accounts}
        open={open}
        docUnit={docUnit}
        date={date}
        tried={tried}
        errors={{}}
      />
      {open > 0n ? (
        <TextField
          label={t("core.shop.pay_until")}
          type="date"
          value={dueText}
          onChange={setDue}
          testId="finalize-due"
        />
      ) : null}
      {open < 0n ? (
        <p role="alert" className="text-caption text-destructive">
          {t("core.shop.too_much")}
        </p>
      ) : null}
      {convert.error ? (
        <p role="alert" className="text-caption text-destructive">
          {errorText(convert.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** A cheque of this invoice: where it stands, and the two things that happen to it. */
export function ShopChequeActions({ cheque }: { cheque: NonNullable<InvoicePayment["cheque"]> }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const move = useCoreMutation("core.cheque.status");
  const [sure, setSure] = useState(false);
  // a seller sees where a cheque stands; banking it and bouncing it are the owner's
  const full = useSeesCost();
  const live = ["on_hand", "deposited", "issued"].includes(cheque.status);
  const run = async (steps: readonly ChequeStatus[]) => {
    try {
      for (const status of steps) await move.mutateAsync({ id: cheque.id, status });
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
    setSure(false);
  };
  // the books take a received cheque to the bank before they can call it collected
  const clear: ChequeStatus[] =
    cheque.status === "issued" ? ["paid"] : cheque.status === "on_hand" ? ["deposited", "cleared"] : ["cleared"];
  return (
    <span className="flex flex-wrap items-center gap-2" data-testid="invoice-cheque">
      <StatusChip tone={cheque.status === "bounced" ? "loss" : live ? "warning" : "profit"}>
        {t(`core.cheque.status.${cheque.status}`)}
      </StatusChip>
      {!live || !full ? null : sure ? (
        <>
          <span className="text-caption">{t("core.shop.cheque_bounce_sure")}</span>
          <Button
            variant="destructive"
            size="sm"
            disabled={move.isPending}
            onClick={() => void run(["bounced"])}
            data-testid="cheque-bounce-ok"
          >
            {t("core.shop.cheque_bounce")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSure(false)}>
            {t("core.common.cancel")}
          </Button>
        </>
      ) : (
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={move.isPending}
            onClick={() => void run(clear)}
            data-testid="cheque-clear"
          >
            {t("core.shop.cheque_clear")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSure(true)} data-testid="cheque-bounce">
            {t("core.shop.cheque_bounce")}
          </Button>
        </>
      )}
    </span>
  );
}

/** The goods this invoice moved in or out of the shelves. */
export function ShopMoves({ moves }: { moves: NonNullable<Invoice["moves"]> }) {
  const t = useT();
  const fmt = useFormat();
  return (
    <Panel title={t("core.shop.stock_moves")} testId="invoice-moves">
      {moves.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("core.shop.no_stock_moves")}</p>
      ) : (
        <ul className="flex flex-col divide-y text-small">
          {moves.map((m, n) => (
            <li key={`${m.item_name}-${n}`} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0">
                {m.item_name}
                <span className="block text-caption text-muted-foreground">
                  {[m.warehouse_name, fmt.date(m.date)].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <StatusChip tone={m.direction === "in" ? "profit" : "neutral"}>
                  {t(m.direction === "in" ? "core.shop.moved_in" : "core.shop.moved_out")}
                </StatusChip>
                <Amount value={fmt.number(m.qty)} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Sends the quotation as text: the phone's share sheet where there is one, else the clipboard. */
export function ShopShare({ invoice }: { invoice: Invoice }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const company = useCoreQuery("core.settings.get", {}).data?.company;
  const share = async () => {
    // the customer gets the price in the currency it was quoted in
    const doc = !!invoice.owed_unit;
    const tax = (doc ? invoice.doc_tax : invoice.tax) ?? invoice.tax;
    const text = [
      company?.name ?? "",
      `${t("core.shop.quotation")} ${invoice.number} · ${fmt.date(invoice.date)}`,
      "",
      ...invoice.lines.map((l) => {
        const off = (doc ? l.doc_discount : l.discount) ?? l.discount;
        const less = BigInt(off.minor) ? ` (${t("core.invoice.discount")} ${money.full(off)})` : "";
        const each = money.full((doc ? l.doc_unit_price : l.unit_price) ?? l.unit_price);
        return `${l.item_name}: ${fmt.number(l.qty)} × ${each}${less} = ${money.full((doc ? l.doc_total : l.total) ?? l.total)}`;
      }),
      "",
      ...(BigInt(tax.minor) ? [`${t("core.invoice.tax")}: ${money.full(tax)}`] : []),
      `${t("core.invoice.total")}: ${money.full((doc ? invoice.doc_total : invoice.total) ?? invoice.total)}`,
    ]
      .join("\n")
      .trim();
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast.add({ title: t("core.shop.share_copied"), type: "success" });
      }
    } catch {
      // the share sheet was closed: nothing was sent and nothing is wrong
    }
  };
  return (
    <Button variant="outline" onClick={() => void share()} data-testid="invoice-share">
      <Share2 aria-hidden />
      {t("core.shop.share")}
    </Button>
  );
}

/** One quiet line for those who may see cost: the server sends the figure to nobody else. */
export function ShopProfit({ profit }: { profit: NonNullable<Invoice["profit"]> }) {
  const t = useT();
  const money = useMoney();
  const loss = profit.minor.startsWith("-");
  const amount = money.full(loss ? { ...profit, minor: intStr(profit.minor.slice(1)) } : profit);
  return (
    <p className="mt-2 text-small text-muted-foreground" data-testid="invoice-profit">
      {t(loss ? "core.shop.sale_loss" : "core.shop.sale_profit", { amount })}
    </p>
  );
}
