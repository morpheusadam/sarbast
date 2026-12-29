import {
  type InstalmentLine,
  type InstalmentPeriod,
  type InstalmentPlan,
  intStr,
  type InvoiceSummary,
  isoDate,
  type Money,
} from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, FormField, Lookup, lastOr, QueryState, StatusChip, useToast, writeLast } from "@sarbast/ui-kit";
import { CreditCard, Plus } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { useShop } from "../shop";
import { useSeesCost } from "./staff";
import { FormDialog, Panel, Screen, SelectField, TextField, toMinor } from "../ui";
import { CreditPayDialog } from "./credit-pay";
import { InstalmentTermDialog } from "./instalment-print";

/** A percent as typed to basis points: two decimals, like a two-decimal currency. */
const toBp = (text: string) => (text.trim() ? toMinor(text, "USD") : "0");
/** A typed whole number (Persian or Latin digits). */
const toCount = (text: string) => (text.trim() ? toMinor(text, baseUnit()) : null);

const PERIODS: InstalmentPeriod[] = ["days", "weekly", "monthly", "jalali_monthly"];

function SaveError({ error }: { error: unknown }) {
  const errorText = useErrorText();
  return error ? (
    <p role="alert" className="text-small text-destructive">
      {errorText(error as Parameters<typeof errorText>[0])}
    </p>
  ) : null;
}

function NewPlanDialog({ planned, onClose }: { planned: ReadonlySet<string>; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const money = useMoney();
  const shop = useShop();
  const pickerId = useId();
  // the shop searches the unsettled sales on the server, so an old one is found too
  const [search, setSearch] = useState("");
  const typed = useDeferredValue(search).trim();
  const openSales = useCoreQuery(
    "core.invoice.page",
    { kind: "sale", status: "posted", pay: "open", limit: 50, ...(typed ? { search: typed } : {}) },
    shop,
    true,
  );
  const [picked, setPicked] = useState<InvoiceSummary>();
  const allSales = useCoreQuery("core.invoice.list", { kind: "sale" }, !shop);
  const save = useCoreMutation("core.instalment.create");
  const errors = useFieldErrors(save.error);
  const [invoice, setInvoice] = useState("");
  const [count, setCount] = useState("3");
  const [first, setFirst] = useState("");
  const [every, setEvery] = useState("30");
  const [interest, setInterest] = useState("");
  const [late, setLate] = useState("");
  const [early, setEarly] = useState("");
  const [grace, setGrace] = useState("");
  const [down, setDown] = useState("");
  const [period, setPeriod] = useState<InstalmentPeriod>("days");
  const [cheques, setCheques] = useState("");
  const [tried, setTried] = useState(false);
  const open = ((shop ? openSales.data?.rows : allSales.data) ?? []).filter(
    (i) => i.status === "posted" && i.pay_status !== "paid" && !planned.has(i.id),
  );
  const left = (i: InvoiceSummary) =>
    money.full({ unit: i.total.unit, minor: intStr(String(BigInt(i.total.minor) - BigInt(i.paid.minor))) });
  const label = (i: InvoiceSummary) => `${i.number} · ${i.party_name} · ${left(i)}`;
  // the chosen one stays in the list while another search runs, so the box keeps its name
  const listed = picked && !open.some((i) => i.id === picked.id) && !typed ? [picked, ...open] : open;
  const parts = Number(toCount(count) ?? 0);
  const required = t("core.validation.required");
  const unit = (picked ?? open.find((i) => i.id === invoice))?.total.unit ?? baseUnit();
  const downMinor = down.trim() ? toMinor(down, unit) : null;
  const chequeList = cheques
    .split(/[,،;\n]/)
    .map((c) => c.trim())
    .filter((c, k, all) => c || k < all.length - 1);

  const submit = () => {
    setTried(true);
    if (!invoice || parts < 1) return;
    save.mutate(
      {
        invoice_id: invoice,
        count: parts,
        ...(first ? { first_due: isoDate(first) } : {}),
        every_days: Number(toCount(every) ?? 30),
        interest_bp: Number(toBp(interest) ?? 0),
        late_bp: Number(toBp(late) ?? 0),
        early_bp: Number(toBp(early) ?? 0),
        grace_days: Number(toCount(grace) ?? 0),
        ...(period !== "days" ? { period } : {}),
        ...(downMinor && downMinor !== "0" ? { down_payment_minor: intStr(downMinor) } : {}),
        ...(chequeList.some(Boolean) ? { cheques: chequeList } : {}),
      },
      {
        onSuccess: () => {
          toast.add({ title: t("core.instalment.created"), type: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.instalment.new")}
      description={t("core.instalment.new_description")}
      submitLabel={t("core.instalment.schedule")}
      pending={save.isPending}
      onSubmit={submit}
      testId="instalment-new"
    >
      {shop ? (
        <FormField
          label={t("core.instalment.invoice")}
          htmlFor={pickerId}
          error={tried && !invoice ? required : errors.invoice_id}
          required
        >
          <Lookup
            id={pickerId}
            label={t("core.instalment.invoice")}
            placeholder="—"
            empty={t("kit.no_results")}
            value={invoice}
            remote
            busy={openSales.isFetching || search.trim() !== typed}
            onQueryChange={setSearch}
            onSelect={(id) => {
              setInvoice(id);
              setPicked(listed.find((i) => i.id === id));
            }}
            columns={[{ label: t("core.instalment.invoice") }]}
            options={listed.map((i) => ({ id: i.id, label: label(i), cells: [label(i)] }))}
            invalid={tried && !invoice}
            testId="instalment-invoice"
          />
        </FormField>
      ) : (
        <SelectField
          label={t("core.instalment.invoice")}
          value={invoice}
          onChange={setInvoice}
          options={open.map((i) => ({ value: i.id, label: label(i) }))}
          searchable
          placeholder="—"
          error={tried && !invoice ? required : errors.invoice_id}
          required
          testId="instalment-invoice"
        />
      )}
      {invoice ? (
        <p data-testid="instalment-unit" className="text-small text-muted-foreground">
          {t("core.fx.currency")}: {unit}
        </p>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.instalment.count")}
          value={count}
          onChange={setCount}
          inputMode="numeric"
          entry="number"
          example={t("core.cua.ex.count")}
          error={tried && parts < 1 ? required : errors.count}
          required
          testId="instalment-count"
        />
        <TextField
          label={t("core.instalment.down_payment")}
          value={down}
          onChange={setDown}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          error={errors.down_payment_minor}
          testId="instalment-down"
        />
        <SelectField
          label={t("core.instalment.period")}
          value={period}
          onChange={(v) => setPeriod(v as InstalmentPeriod)}
          options={PERIODS.map((p) => ({ value: p, label: t(`core.instalment.period_${p}`) }))}
          testId="instalment-period"
        />
        {period === "days" ? (
          <TextField
            label={t("core.instalment.every_days")}
            value={every}
            onChange={setEvery}
            inputMode="numeric"
            entry="number"
            example={t("core.cua.ex.days")}
          />
        ) : null}
        <TextField
          label={t("core.instalment.first_due")}
          value={first}
          onChange={setFirst}
          type="date"
          hint={t("core.instalment.first_due_hint")}
          error={errors.first_due}
        />
        <TextField
          label={t("core.instalment.interest")}
          value={interest}
          onChange={setInterest}
          inputMode="decimal"
          entry="number"
          example={t("core.cua.ex.percent")}
          error={errors.interest_bp}
          testId="instalment-interest"
        />
        <TextField
          label={t("core.instalment.late_rate")}
          value={late}
          onChange={setLate}
          inputMode="decimal"
          entry="number"
          example={t("core.cua.ex.percent")}
          error={errors.late_bp}
        />
        <TextField
          label={t("core.instalment.grace_days")}
          value={grace}
          onChange={setGrace}
          inputMode="numeric"
          entry="number"
          example={t("core.cua.ex.days")}
        />
        <TextField
          label={t("core.instalment.early_rate")}
          value={early}
          onChange={setEarly}
          inputMode="decimal"
          entry="number"
          example={t("core.cua.ex.percent")}
          error={errors.early_bp}
        />
      </div>
      <TextField
        label={t("core.instalment.cheques")}
        value={cheques}
        onChange={setCheques}
        hint={t("core.instalment.cheques_hint")}
        example={t("core.cua.ex.cheques")}
        error={errors.cheques}
        testId="instalment-cheques"
      />
      <SaveError error={save.error} />
    </FormDialog>
  );
}

/** Receive one line; the payable amount follows the chosen date, a typed fee or discount replaces it. */
function PayDialog({ plan, line, onClose }: { plan: InstalmentPlan; line: InstalmentLine; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const money = useMoney();
  const accounts = useCoreQuery("core.money.accounts", {});
  const [date, setDate] = useState<string>(workingDate());
  const asOf = useCoreQuery("core.instalment.list", { date: isoDate(date || todayIso()) });
  const save = useCoreMutation("core.instalment.pay");
  const errors = useFieldErrors(save.error);
  // a seller takes what is due; changing the late fee or giving a discount is the owner's
  const mayAdjust = useSeesCost();
  const [account, setAccount] = useState("");
  const [fee, setFee] = useState("");
  const [discount, setDiscount] = useState("");
  const [partial, setPartial] = useState("");
  const now = asOf.data?.flatMap((p) => p.lines).find((l) => l.id === line.id) ?? line;
  const unit = line.amount.unit;
  const fee_minor = fee.trim() ? toMinor(fee, unit) : null;
  const discount_minor = discount.trim() ? toMinor(discount, unit) : null;
  const typed = fee_minor !== null || discount_minor !== null;
  const left = BigInt(line.amount.minor) - BigInt(line.received_part.minor);
  const part_minor = partial.trim() ? toMinor(partial, unit) : null;
  const isPart = part_minor !== null && BigInt(part_minor) > 0n && BigInt(part_minor) < BigInt(now.payable.minor);
  const payable: Money = isPart
    ? { unit, minor: intStr(String(part_minor)) }
    : typed
      ? { unit, minor: intStr(String(left + BigInt(fee_minor ?? 0) - BigInt(discount_minor ?? 0))) }
      : now.payable;
  const accountIds = (accounts.data ?? []).map((a) => a.id);
  const chosen = account || lastOr("instalment.account", accountIds, accounts.data?.[0]?.id ?? "");
  const [tried, setTried] = useState(false);
  // The options may still be loading: show the field error instead of sending an empty account.
  const accountError = errors.account_id ?? (tried && !chosen ? t("core.error.money.account_required") : undefined);

  const submit = () => {
    if (!chosen) {
      setTried(true);
      return;
    }
    save.mutate(
      {
        id: line.id,
        account_id: chosen,
        date: isoDate(date || todayIso()),
        ...(fee_minor !== null ? { fee_minor } : {}),
        ...(discount_minor !== null ? { discount_minor } : {}),
        ...(isPart && part_minor !== null ? { amount_minor: intStr(part_minor) } : {}),
      },
      {
        onSuccess: (done) => {
          writeLast("instalment.account", chosen);
          toast.add({ title: t("core.instalment.received", { number: done.number }), type: "success" });
          onClose();
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("core.instalment.receive_title", { number: line.seq, invoice: plan.invoice_number })}
      description={plan.party_name}
      submitLabel={t("core.instalment.receive")}
      pending={save.isPending}
      onSubmit={submit}
      testId="instalment-pay"
    >
      <SelectField
        label={t("core.money.account")}
        value={chosen}
        onChange={setAccount}
        options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
        searchable
        error={accountError}
        required
      />
      <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" error={errors.date} />
      <TextField
        label={t("core.instalment.amount_now")}
        value={partial}
        onChange={setPartial}
        inputMode="decimal"
        entry="money"
        example={t("core.cua.ex.amount")}
        hint={t("core.instalment.amount_now_hint")}
        error={errors.amount_minor}
        testId="instalment-partial"
      />
      <div className="grid gap-4 md:grid-cols-2" hidden={!mayAdjust}>
        <TextField
          label={t("core.instalment.fee")}
          value={fee}
          onChange={setFee}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          error={errors.fee_minor}
        />
        <TextField
          label={t("core.instalment.discount")}
          value={discount}
          onChange={setDiscount}
          inputMode="decimal"
          entry="money"
          example={t("core.cua.ex.amount")}
          error={errors.discount_minor}
          testId="instalment-discount"
        />
      </div>
      <output className="flex flex-col gap-1 rounded-md bg-muted p-3" data-testid="instalment-payable">
        <span>
          {t("core.instalment.amount")}: {money.full(line.amount)}
        </span>
        <span className="text-h3 font-bold">
          {t("core.instalment.payable")}: {money.full(payable)}
        </span>
      </output>
      <SaveError error={save.error} />
    </FormDialog>
  );
}

/** Open instalments that are late or fall due soon. */
function DueSummary() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const due = useCoreQuery("core.instalment.due", { date: isoDate(workingDate()) });
  const overdue = due.data?.overdue ?? [];
  const upcoming = due.data?.upcoming ?? [];
  if (overdue.length + upcoming.length === 0) return null;
  const rows = [...overdue.map((d) => ({ d, late: true })), ...upcoming.map((d) => ({ d, late: false }))].slice(0, 8);
  return (
    <section className="rounded-lg border p-3" data-testid="instalment-due">
      <h2 className="text-h3 font-bold">
        {t("core.instalment.due_title")} ·{" "}
        {t("core.instalment.due_counts", { late: overdue.length, soon: upcoming.length })}
      </h2>
      <ul className="mt-2 flex flex-col">
        {rows.map(({ d, late }) => (
          <li key={d.id} className="flex min-h-9 flex-wrap items-center gap-x-4 border-t py-1 first:border-t-0">
            <span className="font-medium">{d.party_name}</span>
            <bdi dir="ltr">
              {d.invoice_number} #{fmt.number(d.seq)}
            </bdi>
            <span>{fmt.date(d.due_date)}</span>
            <span className={late ? "font-medium text-warning" : ""}>
              {late ? `${t("core.instalment.overdue", { count: d.overdue_days })} · ` : ""}
              {money.full(d.payable)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Opt-in SMS reminders before an instalment falls due (default off); sending is manual. */
function ReminderPanel() {
  const shop = useShop(); // the shop only puts them in Text messages
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const rule = useCoreQuery("core.instalment.reminder_settings", {});
  const save = useCoreMutation("core.instalment.reminder_save");
  const send = useCoreMutation("core.instalment.reminder_send");
  const [enabled, setEnabled] = useState(false);
  const [days, setDays] = useState("3");
  const [seeded, setSeeded] = useState(false);
  if (rule.data && !seeded) {
    setSeeded(true);
    setEnabled(rule.data.enabled);
    setDays(rule.data.days);
  }
  return (
    <Panel title={t("core.instalment.reminder_title")} testId="instalment-reminders">
      <p className="text-small text-muted-foreground">{t("core.instalment.reminder_hint")}</p>
      <label className="mt-2 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          data-testid="reminder-enabled"
        />
        {t("core.instalment.reminder_enabled")}
      </label>
      <div className="mt-2 max-w-48">
        <TextField
          label={t("core.instalment.reminder_days")}
          value={days}
          onChange={setDays}
          inputMode="numeric"
          entry="number"
          example={t("core.cua.ex.days")}
          dir="ltr"
          testId="reminder-days"
        />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="outline"
          data-testid="reminder-save"
          onClick={() =>
            save.mutate(
              { enabled, days: intStr(days.trim() || "3") },
              {
                onSuccess: () => toast.add({ title: t("core.instalment.reminder_saved"), type: "success" }),
                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
              },
            )
          }
        >
          {t("core.common.save")}
        </Button>
        <Button
          data-testid="reminder-send"
          onClick={() =>
            send.mutate(
              { date: isoDate(workingDate()) },
              {
                onSuccess: (r) =>
                  toast.add({
                    title: r.enabled
                      ? t(shop ? "core.sms.instalment_queued" : "core.instalment.reminder_sent", {
                          sent: r.sent,
                          already: r.already,
                          no_phone: r.no_phone,
                        })
                      : t("core.instalment.reminder_off"),
                    type: "success",
                  }),
                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
              },
            )
          }
        >
          {t("core.instalment.reminder_send")}
        </Button>
      </div>
    </Panel>
  );
}

export function InstalmentsScreen() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.instalment.list", {});
  const cancel = useCoreMutation("core.instalment.cancel");
  const [creating, setCreating] = useState(false);
  const [creditPay, setCreditPay] = useState(false);
  const [paying, setPaying] = useState<{ plan: InstalmentPlan; line: InstalmentLine } | null>(null);
  const [cancelling, setCancelling] = useState<InstalmentPlan | null>(null);
  const [termPlan, setTermPlan] = useState<InstalmentPlan | null>(null);
  // reminders, the credit service and cancelling a plan are the owner's
  const full = useSeesCost();
  const plans = list.data ?? [];
  const planned = new Set(plans.filter((p) => p.status === "active").map((p) => p.invoice_id));

  return (
    <Screen
      title={t("core.nav.instalments")}
      description={t("core.instalment.description")}
      actions={
        <>
          {full ? (
            <Button variant="outline" onClick={() => setCreditPay(true)} data-testid="credit-pay-open">
              <CreditCard aria-hidden className="size-3.5" />
              {t("gold.ppeople.credit.open")}
            </Button>
          ) : null}
          <Button onClick={() => setCreating(true)} data-testid="instalment-add">
            <Plus aria-hidden />
            {t("core.instalment.new")}
          </Button>
        </>
      }
    >
      {full ? <ReminderPanel /> : null}
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
      >
        {plans.length === 0 ? (
          <p className="text-muted-foreground">{t("core.instalment.empty")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <DueSummary />
            <ul className="flex flex-col gap-4" data-testid="instalment-plans">
              {plans.map((plan) => (
                <li key={plan.id} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-h3 font-bold">{plan.party_name}</h2>
                    <bdi dir="ltr">{plan.invoice_number}</bdi>
                    <StatusChip tone={plan.status === "closed" ? "posted" : "info"}>
                      {t(plan.status === "closed" ? "core.instalment.settled" : "core.instalment.running")}
                    </StatusChip>
                    <Button
                      variant="ghost"
                      size="sm"
                      className={
                        plan.status === "active" && plan.lines.every((l) => l.status !== "paid") ? "" : "ms-auto"
                      }
                      onClick={() => setTermPlan(plan)}
                    >
                      {t("core.instalment.term_doc")}
                    </Button>
                    {full && plan.status === "active" && plan.lines.every((l) => l.status !== "paid") ? (
                      <Button variant="ghost" size="sm" className="ms-auto" onClick={() => setCancelling(plan)}>
                        {t("core.instalment.cancel_plan")}
                      </Button>
                    ) : null}
                  </div>
                  <ol className="mt-2 flex flex-col">
                    {plan.lines
                      .filter((l) => l.status !== "void")
                      .map((l) => (
                        <li key={l.id} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-t py-1">
                          <span>{l.is_down ? t("core.instalment.down_payment") : fmt.number(l.seq)}</span>
                          <span>{fmt.date(l.due_date)}</span>
                          <span className="font-medium">{money.full(l.status === "paid" ? l.payable : l.amount)}</span>
                          {l.cheque_number ? (
                            <span className="text-muted-foreground">
                              {t("core.instalment.cheque_no", { number: l.cheque_number })}
                            </span>
                          ) : null}
                          {l.status === "open" && BigInt(l.received_part.minor) > 0n ? (
                            <span className="text-success">
                              {t("core.instalment.received_part", { amount: money.full(l.received_part) })}
                            </span>
                          ) : null}
                          {l.status === "paid" && l.paid_date ? (
                            <span className="text-success">
                              {t("core.instalment.paid_on", { date: fmt.date(l.paid_date) })}
                            </span>
                          ) : null}
                          {l.status === "open" && l.overdue_days > 0 ? (
                            <span className="font-medium text-warning">
                              {t("core.instalment.overdue", { count: l.overdue_days })} · {money.full(l.payable)}
                            </span>
                          ) : null}
                          {l.status === "open" ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="ms-auto"
                              aria-label={t("core.instalment.receive_line", {
                                number: l.seq,
                                invoice: plan.invoice_number,
                              })}
                              onClick={() => setPaying({ plan, line: l })}
                            >
                              {t("core.instalment.receive")}
                            </Button>
                          ) : null}
                        </li>
                      ))}
                  </ol>
                </li>
              ))}
            </ul>
          </div>
        )}
      </QueryState>
      {termPlan ? <InstalmentTermDialog plan={termPlan} onClose={() => setTermPlan(null)} /> : null}
      {creating ? <NewPlanDialog planned={planned} onClose={() => setCreating(false)} /> : null}
      {creditPay ? <CreditPayDialog onClose={() => setCreditPay(false)} /> : null}
      {paying ? <PayDialog plan={paying.plan} line={paying.line} onClose={() => setPaying(null)} /> : null}
      {cancelling ? (
        <FormDialog
          open
          onOpenChange={(o) => !o && setCancelling(null)}
          title={t("core.instalment.cancel_plan")}
          description={t("core.instalment.cancel_description")}
          submitLabel={t("core.instalment.cancel_plan")}
          pending={cancel.isPending}
          onSubmit={() =>
            cancel.mutate(
              { id: cancelling.id },
              {
                onSuccess: () => {
                  toast.add({ title: t("core.instalment.cancelled"), type: "success" });
                  setCancelling(null);
                },
              },
            )
          }
        >
          <SaveError error={cancel.error} />
        </FormDialog>
      ) : null}
    </Screen>
  );
}
