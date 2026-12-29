import {
  type IntStr,
  isoDate,
  type MoneyAccount,
  type PayMethod,
  type Money,
  type PosAttempt,
  type ShopPaymentDoc,
} from "@sarbast/client-core";
import { PartyField } from "../party-field";
import { minorToText } from "../voice/parse";
import { baseUnit, currencyScale, dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  Kbd,
  KEYS,
  matchKey,
  NativeSelect,
  NumberInput,
  SearchSelect,
  TemplateMenu,
  useFormTemplates,
  PrintPortal,
  useSheetPrefs,
  useToast,
  lastOr,
  writeLast,
} from "@sarbast/ui-kit";
import { Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { iqdOf, useCoreMutation, useCoreQuery, useErrorText, useMoney, useListNames, workingDate } from "../lib";
import { amountError, TextField, toMinor, DateBox } from "../ui";
import { DrCrFooter } from "../drcr-footer";
import { accountUnits, CurrencyChip, FxRateBlock, NO_FX, type FxState } from "../fx";
import { baseEquivalent, fromBase } from "../fx-math";
import { useShop } from "../shop";
import { InvoicePicker, openOf } from "./settle-invoices";
import { QuickParty } from "./quick-party";
import { PosPayBlock } from "./pos-terminal";
import { useAltT, useTemplateLabels } from "./template-hotkey";

export const METHODS: readonly PayMethod[] = ["cash", "card", "transfer", "cheque"];

export interface Prefill {
  kind: "receipt" | "payment";
  party?: string;
  invoice?: string;
  /** Amount due in minor units, when settling a document. */
  amount?: string;
  /** Fields read from a slip photo and checked by the user; they only fill the form, nothing is posted. */
  slip?: { amount: string; date: string; reference: string };
  /** Fields read from a spoken sentence and checked by the user; they only fill the form, nothing is posted. */
  voice?: { date: string; unit: string; amountMinor: string; rate: string; description: string };
  /** Shop: the saved receipt or payment being corrected, with what it had. Nothing changes until saved. */
  replaces?: ShopPaymentDoc;
}

interface Tender {
  key: number;
  method: PayMethod;
  account: string;
  amount: string;
  reference: string;
  /** Cheque tenders only. */
  due: string;
  bank: string;
  written: string;
  note: string;
  /** Rate facts when the chosen account holds a foreign currency. */
  fx: FxState;
}

/** A tender already posted; the save call only answers with id and number. */
interface Posted {
  id: string;
  number: string;
  method: PayMethod;
  account: string;
  amount: Money;
  reference: string;
}

const tender = (key: number, method: PayMethod): Tender => ({
  key,
  method,
  account: "",
  amount: "",
  reference: "",
  due: "",
  bank: "",
  written: "",
  note: "",
  fx: NO_FX,
});

/** Minor units back to the text a user would type. */
function toText(minor: bigint, unit: string = baseUnit()): string {
  const scale = currencyScale(unit);
  const digits = minor.toString().padStart(scale + 1, "0");
  return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
}

function defaultAccount(
  accounts: readonly MoneyAccount[],
  method: PayMethod,
  company?: { default_cash_box?: string; default_doc_currency?: string },
): string {
  const kind = method === "cash" ? "cash" : "bank";
  // smart default: the account last used for this method, while it is still offered
  const last = lastOr(
    `settle.account.${method}`,
    accounts.map((a) => a.id),
    "",
  );
  if (last) return last;
  // then the company defaults: the named cash box, then a box in the default document currency
  const box = company?.default_cash_box?.trim().toLowerCase();
  const named =
    method === "cash" && box
      ? accounts.find((a) => a.kind === "cash" && a.name.trim().toLowerCase() === box)
      : undefined;
  const cur = company?.default_doc_currency?.trim();
  const inCur = cur ? accounts.find((a) => a.kind === kind && a.balance.unit === cur) : undefined;
  return (named ?? inCur ?? accounts.find((a) => a.kind === kind) ?? accounts[0])?.id ?? "";
}

/**
 * One panel to receive from a customer, pay a supplier or settle a document with
 * several tenders. Every filled row is saved as its own receipt or payment.
 */
export function SettlePanel({ prefill, onClose }: { prefill: Prefill; onClose: () => void }) {
  const t = useT();
  const banks = useListNames("bank");
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const ids = useId();
  const receipt = prefill.kind === "receipt";

  const accounts = useCoreQuery("core.money.accounts", {});
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const settingsData = useCoreQuery("core.settings.get", {}).data;
  const company = settingsData?.company;
  const autoPrint = (settingsData?.print.auto_print && settingsData.print.auto_print_receipts) ?? false;
  const save = useCoreMutation("core.money.save");
  const plan = useCoreMutation("core.instalment.create");
  // the rest of a sale invoice can go on an instalment plan in the same step
  const canPlan = receipt && !!prefill.invoice;
  type SettleTemplate = {
    party: string;
    memo: string | null;
    rows: Pick<Tender, "method" | "account" | "amount" | "reference">[];
  };
  const tpl = useFormTemplates<SettleTemplate>(receipt ? "receipt" : "payment");
  const tplLabels = useTemplateLabels();
  useAltT("settle-templates");
  const [planRest, setPlanRest] = useState(false);
  const [planCount, setPlanCount] = useState("3");
  const [planFirst, setPlanFirst] = useState("");

  const shop = useShop();
  const old = prefill.replaces;
  const record = useCoreMutation("core.money.record");
  const [party, setParty] = useState(prefill.party ?? "");
  const [date, setDate] = useState<string>(old?.date || prefill.slip?.date || prefill.voice?.date || workingDate());
  const [chosen, setChosen] = useState<string[]>(
    old?.settles?.map((i) => i.id) ?? (prefill.invoice ? [prefill.invoice] : []),
  );
  // another contact has other invoices
  const pickParty = (id: string) => {
    if (id !== party) setChosen([]);
    setParty(id);
  };
  // the rate of the currency the chosen invoices are owed in, when the money is another one
  // a correction starts from the rates the document was saved with
  const [owedFx, setOwedFx] = useState<FxState>(
    old?.settle_rate ? { rate: old.settle_rate, source: "manual", at: "" } : NO_FX,
  );
  const openInvoices = useCoreQuery(
    "core.invoice.page",
    { party_id: party, kind: receipt ? "sale" : "purchase", pay: "open", limit: 100 },
    shop && !!party,
  );
  // the document description starts as «received from / paid to <party>» until the user types their own
  const [memo, setMemo] = useState<string | null>(old?.memo || prefill.voice?.description || null);
  const [destAccount, setDestAccount] = useState(old?.destination_account ?? "");
  const [destName, setDestName] = useState(old?.destination_name ?? "");
  const [rows, setRows] = useState<Tender[]>(() => [
    old
      ? {
          ...tender(1, old.method),
          account: old.account_id,
          amount: toText(BigInt((old.batch_amount ?? old.amount).minor), old.amount.unit),
          reference: old.reference,
          due: old.cheque_due ?? "",
          bank: old.cheque_bank ?? "",
          written: old.cheque_written ?? "",
          note: old.cheque_note ?? "",
          fx: old.rate ? { rate: old.rate, source: old.rate_source ?? "manual", at: old.rate_at ?? "" } : NO_FX,
        }
      : prefill.slip
        ? { ...tender(1, "transfer"), amount: prefill.slip.amount, reference: prefill.slip.reference }
        : prefill.voice
          ? { ...tender(1, "cash"), amount: minorToText(prefill.voice.amountMinor, prefill.voice.unit) }
          : tender(1, "cash"),
  ]);
  // a spoken foreign amount needs the account of that currency (and its rate) once the accounts have loaded
  const voiceFilled = useRef(false);
  useEffect(() => {
    const v = prefill.voice;
    const list = accounts.data;
    if (!v || !list || voiceFilled.current) return;
    voiceFilled.current = true;
    const open = list.filter((a) => !a.hide_in_vouchers && a.balance.unit === v.unit);
    const acc = open.find((a) => a.kind === "cash") ?? open[0];
    setRows((rs) =>
      rs.map((r, i) => {
        if (i !== 0) return r;
        // no account in that currency: leave the amount empty rather than read it in the wrong unit
        if (!acc) return v.unit === baseUnit() ? r : { ...r, amount: "" };
        return {
          ...r,
          account: acc.id,
          method: acc.kind === "cash" ? "cash" : "transfer",
          fx: v.rate && v.unit !== baseUnit() ? { rate: v.rate, source: "manual", at: "" } : r.fx,
        };
      }),
    );
  }, [accounts.data, prefill.voice]);
  const nextKey = useRef(2);
  const current = useRef(1);
  const [saved, setSaved] = useState<Posted[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const sheet = useSheetPrefs();
  const amounts = useRef(new Map<number, HTMLInputElement>());
  const partyInput = useRef<HTMLInputElement | null>(null);

  const picked = (parties.data ?? []).find((p) => p.id === party);
  const partyName = picked?.name ?? "";
  // what the picked party owes us (+) or we owe them (-), shown before the cashier types an amount (exam 68)
  const partyBalance = picked ? BigInt(picked.balance.minor) : 0n;
  const settleAmount = receipt ? (partyBalance > 0n ? partyBalance : 0n) : partyBalance < 0n ? -partyBalance : 0n;
  const memoText =
    memo ?? (partyName ? t(receipt ? "core.money.memo_receipt" : "core.money.memo_payment", { party: partyName }) : "");
  // every contact can pay or be paid, a customer can be refunded (exam 124)
  const options = (parties.data ?? [])
    .filter((p) => p.active || p.id === prefill.party)
    .map((p) => ({ id: p.id, label: p.name, cells: [p.name] }));

  const paid = saved.reduce((sum, d) => sum + BigInt(d.amount.minor), 0n);
  const accountsAll = (accounts.data ?? []).filter((a) => !a.hide_in_vouchers);
  const unitOf = (r: Tender) =>
    (accountsAll.find((a) => a.id === (r.account || defaultAccount(accountsAll, r.method, company))) ?? accountsAll[0])
      ?.balance.unit ?? baseUnit();
  /** What a row counts for in the base currency (a foreign row through its typed or table rate). */
  const baseOf = (r: Tender) => {
    const unit = unitOf(r);
    const minor = BigInt(toMinor(r.amount, unit) ?? "0");
    if (unit === baseUnit()) return minor;
    return r.fx.rate ? (baseEquivalent(minor, unit, r.fx.rate, baseUnit()) ?? 0n) : 0n;
  };
  const entered = rows.reduce((sum, r) => sum + baseOf(r), 0n);
  const units = accountUnits(accountsAll);
  // the corrected document's invoices are listed even when it paid them off
  const kept = old && party === old.party_id ? (old.settles ?? []) : [];
  const invoices = [
    ...(openInvoices.data?.rows ?? []).filter((i) => !kept.some((k) => k.id === i.id)),
    ...kept.map((k) => ({ ...k, total: k.open, paid: { ...k.open, minor: "0" as IntStr } })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));
  const ticked = invoices.filter((i) => chosen.includes(i.id));
  const owedUnit = ticked[0] ? openOf(ticked[0]).unit : null;
  const owed = ticked.reduce((sum, i) => sum + BigInt(openOf(i).minor), 0n);
  /** The ticked invoices in the base currency; null while their rate is not known. */
  const owedBase = !owedUnit
    ? null
    : owedUnit === baseUnit()
      ? owed
      : baseEquivalent(owed, owedUnit, owedFx.rate, baseUnit());
  // what is left to pay: in the shop the ticked invoices, else the document's amount
  const toPay = shop ? owedBase : prefill.amount ? BigInt(prefill.amount) - paid : null;
  const remaining = toPay === null ? null : toPay - entered;
  const filled = rows.filter((r) => r.amount.trim());
  // the shop keeps what is over on the contact's account
  const overDue = !shop && !!prefill.invoice && remaining !== null && remaining < 0n;
  const firstUnit = rows[0] ? unitOf(rows[0]) : baseUnit();
  const needsOwedRate = shop && !!owedUnit && owedUnit !== baseUnit() && owedUnit !== firstUnit;

  /** Put what settles the ticked invoices into a row, converted to the money of its account. */
  const settleInvoices = () => {
    const first = rows.find((r) => !r.amount.trim()) ?? rows[0];
    if (!first || !owedUnit) return;
    const unit = unitOf(first);
    const minor =
      unit === owedUnit
        ? owed
        : unit === baseUnit()
          ? owedBase
          : owedBase === null
            ? null
            : fromBase(owedBase, unit, first.fx.rate, baseUnit());
    if (minor !== null) update(first.key, { amount: toText(minor, unit) });
  };

  const rowError = (r: Tender) => {
    if (!tried || !r.amount.trim()) return null;
    const key = amountError(r.amount, unitOf(r));
    return key ? t(key) : null;
  };
  const partyError = tried && !party ? t("core.error.party.required") : null;
  // a typed whole number, Persian or Latin digits
  const parts = Number(toMinor(planCount, baseUnit()) ?? "0");
  const planning = canPlan && chosen.length < 2 && planRest && remaining !== null && remaining > 0n;
  const badPlan = planning && !(parts >= 1 && parts <= 120);
  const formError = !tried
    ? null
    : filled.length === 0 && !planning
      ? t("core.money.no_amount")
      : overDue
        ? t("core.money.over_due")
        : badPlan
          ? t("core.money.plan_bad_count")
          : null;

  const update = (key: number, patch: Partial<Tender>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const addRow = () => {
    const key = nextKey.current++;
    setRows((list) => [...list, tender(key, "cash")]);
    requestAnimationFrame(() => amounts.current.get(key)?.focus());
  };

  const removeRow = (key: number) => {
    if (rows.length === 1) return;
    const index = rows.findIndex((r) => r.key === key);
    if (index < 0) return;
    const next = rows[index + 1] ?? rows[index - 1];
    setRows(rows.filter((r) => r.key !== key));
    if (next) requestAnimationFrame(() => amounts.current.get(next.key)?.focus());
  };

  const submit = async (print: boolean) => {
    if (busy) return;
    setTried(true);
    const list = (accounts.data ?? []).filter((a) => !a.hide_in_vouchers);
    if (!party || !memoText.trim() || (filled.length === 0 && !planning) || overDue || badPlan || list.length === 0)
      return;
    if (filled.some((r) => amountError(r.amount, unitOf(r)))) return;
    setBusy(true);
    const done = [...saved];
    try {
      for (const r of filled) {
        const accountId = r.account || defaultAccount(list, r.method, company);
        writeLast(`settle.account.${r.method}`, accountId);
        const unit = unitOf(r);
        const minor = toMinor(r.amount, unit) ?? iqdOf("0").minor;
        const foreign = unit !== baseUnit();
        const input = {
          kind: prefill.kind,
          party_id: party,
          account_id: accountId,
          date: isoDate(date),
          amount_minor: minor,
          method: r.method,
          reference: r.reference,
          memo: memoText.trim(),
          ...(prefill.kind === "payment" && destAccount.trim() ? { destination_account: destAccount.trim() } : {}),
          ...(prefill.kind === "payment" && destName.trim() ? { destination_name: destName.trim() } : {}),
          invoice_id: prefill.invoice ?? null,
          ...(foreign && r.fx.rate
            ? { rate: r.fx.rate, rate_source: r.fx.source || "manual", ...(r.fx.at ? { rate_at: r.fx.at } : {}) }
            : {}),
          ...(r.method === "cheque" && r.due ? { cheque_due_date: isoDate(r.due), value_date: isoDate(r.due) } : {}),
          ...(r.method === "cheque" && r.bank ? { cheque_bank: r.bank } : {}),
          ...(r.method === "cheque" && r.written ? { cheque_date: isoDate(r.written) } : {}),
          ...(r.method === "cheque" && r.note.trim() ? { cheque_note: r.note.trim() } : {}),
        };
        const doc = shop
          ? await record.mutateAsync({
              ...input,
              invoice_id: null,
              invoice_ids: chosen,
              // the corrected one is reversed together with the first row that replaces it
              ...(old && done.length === 0 ? { replaces: old.id } : {}),
              ...(needsOwedRate && owedFx.rate ? { settle_rate: owedFx.rate } : {}),
            })
          : await save.mutateAsync(input);
        done.push({
          id: doc.id,
          number: doc.number,
          method: r.method,
          account: list.find((a) => a.id === accountId)?.name ?? "",
          amount: foreign ? { unit, minor } : iqdOf(minor),
          reference: r.reference,
        });
        // A saved row leaves the form, so a retry cannot post it twice.
        setSaved([...done]);
        setRows((all) => all.map((x) => (x.key === r.key ? { ...x, amount: "", reference: "" } : x)));
        toast.add({ title: t("core.money.saved_toast", { number: doc.number }), type: "success" });
      }
      if (planning && prefill.invoice) {
        await plan.mutateAsync({
          invoice_id: prefill.invoice,
          count: parts,
          ...(planFirst ? { first_due: isoDate(planFirst) } : {}),
          every_days: 30,
          interest_bp: 0,
          late_bp: 0,
          early_bp: 0,
          grace_days: 0,
        });
        toast.add({ title: t("core.instalment.created"), type: "success" });
      }
      if ((print || autoPrint) && done.length > 0) setPrinting(true);
      else onClose();
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!printing) return;
    const frame = requestAnimationFrame(() => {
      window.print();
      onClose();
    });
    return () => cancelAnimationFrame(frame);
  }, [printing, onClose]);

  /** A card terminal approved: the server already posted the receipt, so it joins the saved list. */
  const onPosApproved = (a: PosAttempt, label: string, accountName: string) => {
    setSaved((all) => [
      ...all,
      {
        id: a.payment_id ?? a.id,
        number: `POS ${a.trace_no}`,
        method: "card",
        account: accountName || label,
        amount: a.amount,
        reference: a.rrn,
      },
    ]);
    toast.add({ title: t("core.pos.posted_toast", { rrn: a.rrn }), type: "success" });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const run = (action: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    if (matchKey(event, "save")) run(() => void submit(false));
    else if (matchKey(event, "complete")) run(() => void submit(true));
    else if (matchKey(event, "newLine")) run(addRow);
    else if (matchKey(event, "removeLine")) run(() => removeRow(current.current));
    else if (matchKey(event, "party")) run(() => partyInput.current?.focus());
  };

  const onAmountKey = (event: KeyboardEvent<HTMLInputElement>, row: Tender, index: number) => {
    // Spreadsheet-style input (Settings): Ctrl+D copies the amount above.
    if (sheet.fillDown && event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "d") {
      event.preventDefault();
      const above = rows[index - 1];
      if (above) update(row.key, { amount: above.amount });
      return;
    }
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (!row.amount.trim() && remaining !== null && remaining > 0n) {
      update(row.key, { amount: toText(remaining) });
      return;
    }
    const next = rows[index + 1];
    if (next) amounts.current.get(next.key)?.focus();
  };

  const accountList = (accounts.data ?? []).filter((a) => !a.hide_in_vouchers);
  const title = old
    ? t("core.money.correct_title", { number: old.number })
    : t(prefill.invoice ? "core.money.settle_title" : receipt ? "core.money.new_receipt" : "core.money.new_payment");

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-3xl"
        data-testid="payment-dialog"
        onKeyDown={onKeyDown}
      >
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t(receipt ? "core.money.receipt_hint" : "core.money.payment_hint")}</DialogDescription>
          </DialogHeader>

          <div className="flex justify-end">
            <TemplateMenu<SettleTemplate>
              labels={tplLabels}
              templates={tpl.templates}
              today={isoDate(date)}
              canSave={!!party}
              onApply={(x) => {
                tpl.touch(x.id, isoDate(date));
                pickParty(x.payload.party);
                setMemo(x.payload.memo);
                setRows(
                  x.payload.rows.map((r) => {
                    const k = nextKey.current++;
                    return { ...tender(k, r.method), account: r.account, amount: r.amount, reference: r.reference };
                  }),
                );
                toast.add({ title: t("core.template.applied"), type: "info" });
              }}
              onSave={(name, every) =>
                tpl.save(
                  name,
                  {
                    party,
                    memo,
                    rows: rows.map((r) => ({
                      method: r.method,
                      account: r.account,
                      amount: r.amount,
                      reference: r.reference,
                    })),
                  },
                  every,
                  isoDate(date),
                )
              }
              onRemove={tpl.remove}
              testId="settle-templates"
            />
          </div>

          <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <FormField label={t("core.money.party")} htmlFor={`${ids}-party`} error={partyError} required>
              <PartyField
                id={`${ids}-party`}
                ref={partyInput}
                label={t("core.money.party")}
                value={party}
                onSelect={pickParty}
                onNext={() => {
                  const first = rows[0];
                  if (first) amounts.current.get(first.key)?.focus();
                }}
                filter={{ all: true }}
                invalid={!!partyError}
                autoFocus={!prefill.party}
                testId="payment-party"
              />
              <QuickParty onCreated={pickParty} />
              {picked ? (
                <div
                  className="mt-1 flex flex-wrap items-center gap-2 text-caption"
                  data-testid="payment-party-balance"
                >
                  <span className="text-muted-foreground">
                    {t(
                      partyBalance > 0n
                        ? "core.money.party_owes_us"
                        : partyBalance < 0n
                          ? "core.money.party_we_owe"
                          : "core.money.party_settled",
                    )}
                  </span>
                  {partyBalance !== 0n ? (
                    <Amount
                      value={money.amount(picked.balance)}
                      unit={fmt.currency(baseUnit())}
                      className="font-medium"
                    />
                  ) : null}
                  {settleAmount > 0n || (shop && owed > 0n) ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="payment-settle-full"
                      onClick={() => {
                        if (shop && owedUnit) return settleInvoices();
                        const first = rows.find((r) => !r.amount.trim() && unitOf(r) === baseUnit()) ?? rows[0];
                        if (first)
                          update(first.key, {
                            amount: toText(settleAmount),
                            ...(unitOf(first) === baseUnit() ? {} : { account: "", fx: NO_FX }),
                          });
                      }}
                    >
                      {t("core.money.settle_full")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </FormField>
            <TextField label={t("core.invoice.date")} type="date" warnDate value={date} onChange={setDate} required />
          </div>
          <TextField
            label={t("core.money.description_label")}
            value={memoText}
            onChange={setMemo}
            error={tried && !memoText.trim() ? t("core.validation.required") : undefined}
            example={t("core.cua.ex.desc")}
            required
            testId="payment-memo"
          />
          {prefill.kind === "payment" ? (
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                label={t("core.money.destination_account")}
                value={destAccount}
                onChange={setDestAccount}
                example={t("core.cua.ex.account_no")}
                dir="ltr"
                testId="payment-destination-account"
              />
              <TextField
                label={t("core.money.destination_name")}
                value={destName}
                onChange={setDestName}
                example={t("core.example.person")}
                testId="payment-destination-name"
              />
            </div>
          ) : null}

          {shop && party && (invoices.length > 0 || chosen.length > 0) ? (
            <InvoicePicker invoices={invoices} chosen={chosen} onChange={setChosen} />
          ) : null}
          {needsOwedRate && owedUnit ? (
            <FxRateBlock
              unit={owedUnit}
              date={isoDate(date)}
              amount={toText(owed, owedUnit)}
              value={owedFx}
              onChange={setOwedFx}
              defaultLive={old?.settle_rate ? false : undefined}
            />
          ) : null}

          {toPay !== null ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
              <span className="text-small text-muted-foreground">{t("core.money.to_pay")}</span>
              <Amount
                value={money.amount(iqdOf(String(toPay)))}
                unit={fmt.currency(baseUnit())}
                className="font-bold"
              />
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {rows.map((r, index) => {
              const error = rowError(r);
              const n = { n: index + 1 };
              return (
                <div
                  key={r.key}
                  className="grid grid-cols-2 gap-2 border-b pb-2 md:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                  onFocus={() => {
                    current.current = r.key;
                  }}
                >
                  <NativeSelect
                    aria-label={`${t("core.money.method")} ${t("core.money.row", n)}`}
                    value={r.method}
                    onChange={(e) => update(r.key, { method: e.target.value as PayMethod, account: "", fx: NO_FX })}
                  >
                    {METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`core.method.${m}`)}
                      </option>
                    ))}
                  </NativeSelect>
                  <SearchSelect
                    label={`${t("core.money.account")} ${t("core.money.row", n)}`}
                    value={r.account || defaultAccount(accountList, r.method, company)}
                    onChange={(v) => update(r.key, { account: v, fx: NO_FX })}
                    options={accountList.map((a) => ({ value: a.id, label: a.name }))}
                    empty={t("kit.no_results")}
                    testId={index === 0 ? "payment-account" : undefined}
                  />
                  <div className="flex items-center gap-1">
                    <NumberInput
                      ref={(node) => {
                        if (node) amounts.current.set(r.key, node);
                        else amounts.current.delete(r.key);
                      }}
                      aria-label={`${t("core.money.amount")} ${t("core.money.row", n)}`}
                      aria-invalid={error ? true : undefined}
                      example={t("core.cua.ex.amount")}
                      title={error ?? undefined}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end"
                      spreadsheet="money"
                      autoFocus={index === 0 && !!prefill.party}
                      value={r.amount}
                      data-testid={index === 0 ? "payment-amount" : undefined}
                      onValueChange={(v) => update(r.key, { amount: v })}
                      onKeyDown={(e) => onAmountKey(e, r, index)}
                    />
                    <CurrencyChip
                      units={units}
                      value={unitOf(r)}
                      label={`${t("core.fx.currency")} ${t("core.money.row", n)}`}
                      onChange={(u) => {
                        const pick =
                          accountsAll.find(
                            (a) => a.balance.unit === u && a.kind === (r.method === "cash" ? "cash" : "bank"),
                          ) ?? accountsAll.find((a) => a.balance.unit === u);
                        if (pick) update(r.key, { account: pick.id, fx: NO_FX });
                      }}
                    />
                  </div>
                  <Input
                    aria-label={`${t(r.method === "cheque" ? "core.money.cheque_no" : "core.money.reference")} ${t("core.money.row", n)}`}
                    example={r.method === "cheque" ? t("core.cua.ex.chequeno") : t("core.cua.ex.ref")}
                    dir="auto"
                    value={r.reference}
                    onChange={(e) => update(r.key, { reference: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="justify-self-end"
                    aria-label={`${t("core.money.remove_row")} ${t("core.money.row", n)}`}
                    disabled={rows.length === 1}
                    onClick={() => removeRow(r.key)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                  {unitOf(r) !== baseUnit() ? (
                    <FxRateBlock
                      unit={unitOf(r)}
                      date={isoDate(date)}
                      amount={r.amount}
                      value={r.fx}
                      onChange={(fx) => update(r.key, { fx })}
                      defaultLive={old?.rate ? false : undefined}
                    />
                  ) : null}
                  {r.method === "cheque" ? (
                    <div className="col-span-full grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                        {t("core.money.cheque_due")}
                        <DateBox value={r.due} onChange={(v) => update(r.key, { due: v })} />
                      </label>
                      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                        {t("core.money.cheque_bank")}
                        <Input
                          dir="auto"
                          list="settle-banks"
                          example={t("core.cua.ex.bank")}
                          value={r.bank}
                          onChange={(e) => update(r.key, { bank: e.target.value })}
                        />
                        <datalist id="settle-banks">
                          {banks.map((b) => (
                            <option key={b} value={b} />
                          ))}
                        </datalist>
                      </label>
                      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                        {t("core.money.cheque_written")}
                        <DateBox value={r.written} onChange={(v) => update(r.key, { written: v })} />
                      </label>
                      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                        {t("core.money.cheque_note")}
                        <Input
                          dir="auto"
                          example={t("core.cua.ex.note")}
                          value={r.note}
                          onChange={(e) => update(r.key, { note: e.target.value })}
                        />
                      </label>
                    </div>
                  ) : null}
                  {error ? <p className="col-span-full text-caption text-destructive">{error}</p> : null}
                </div>
              );
            })}
            {shop ? null : (
              <DrCrFooter
                debit={receipt ? entered : (toPay ?? entered)}
                credit={receipt ? (toPay ?? entered) : entered}
                unit={baseUnit()}
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={addRow}>
                <Plus aria-hidden />
                {t("core.money.add_row")}
                <Kbd>{KEYS.newLine.label}</Kbd>
              </Button>
              <div className="flex items-center gap-2" aria-live="polite" data-testid="payment-balance">
                <span className="text-small text-muted-foreground">
                  {t(remaining === null ? "core.money.total" : "core.money.remaining")}
                </span>
                <Amount
                  value={money.amount(iqdOf(String(remaining ?? entered)))}
                  unit={fmt.currency(baseUnit())}
                  className="text-h3 font-bold"
                />
              </div>
            </div>
          </div>

          {receipt && party ? (
            <PosPayBlock
              party={party}
              invoice={prefill.invoice}
              date={date}
              defaultAmount={remaining !== null && remaining > 0n ? toText(remaining) : ""}
              onApproved={onPosApproved}
            />
          ) : null}

          {canPlan ? (
            <fieldset className="flex flex-col gap-2 rounded-lg border p-3">
              <label className="flex items-center gap-2 text-small">
                <input
                  type="checkbox"
                  data-testid="payment-plan-rest"
                  checked={planRest}
                  onChange={(e) => setPlanRest(e.target.checked)}
                />
                {t("core.money.plan_rest")}
              </label>
              {planRest ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <TextField
                    label={t("core.money.plan_count")}
                    value={planCount}
                    onChange={setPlanCount}
                    inputMode="numeric"
                    entry="number"
                    example={t("core.cua.ex.count")}
                  />
                  <TextField label={t("core.money.plan_first")} type="date" value={planFirst} onChange={setPlanFirst} />
                </div>
              ) : null}
            </fieldset>
          ) : null}

          {formError ? (
            <p role="alert" className="text-small text-destructive">
              {formError}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("core.common.cancel")}
              <Kbd>{KEYS.close.label}</Kbd>
            </Button>
            <Button type="submit" variant="secondary" disabled={busy}>
              {t("core.common.save")}
              <Kbd>{KEYS.save.label}</Kbd>
            </Button>
            <Button type="button" disabled={busy} onClick={() => void submit(true)}>
              {t("core.money.post_print")}
              <Kbd>{KEYS.complete.label}</Kbd>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>

      {printing ? (
        <PrintPortal>
          <div dir={dirOf(locale)} className="flex flex-col gap-4 p-4 text-black">
            <header className="flex justify-between border-b pb-2">
              <strong>{company?.name}</strong>
              <span>{t(`core.doc_type.${prefill.kind}`)}</span>
              <span>{fmt.date(isoDate(date))}</span>
            </header>
            <p>{options.find((o) => o.id === party)?.label}</p>
            <table className="w-full text-start">
              <tbody>
                {saved.map((d) => (
                  <tr key={d.id} className="border-b">
                    <td className="py-1">
                      <bdi dir="ltr">{d.number}</bdi>
                    </td>
                    <td>{t(`core.method.${d.method}`)}</td>
                    <td>{d.account}</td>
                    <td>
                      <bdi dir="auto">{d.reference}</bdi>
                    </td>
                    <td className="text-end">{money.full(d.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-end font-bold">
              {t("core.money.total")}: {money.full(iqdOf(String(paid)))}
            </p>
          </div>
        </PrintPortal>
      ) : null}
    </Dialog>
  );
}
