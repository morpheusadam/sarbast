import { type InstalmentLine, type InstalmentPlan, intStr, isoDate, type Money } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { CreditCard, Plus } from "lucide-react";
import { useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney, workingDate } from "../lib";
import { FormDialog, Screen, SelectField, TextField, toMinor } from "../ui";
import { CreditPayDialog } from "./credit-pay";
import { InstalmentTermDialog } from "./instalment-print";

/** A percent as typed to basis points: two decimals, like a two-decimal currency. */
const toBp = (text: string) => (text.trim() ? toMinor(text, "USD") : "0");
/** A typed whole number (Persian or Latin digits). */
const toCount = (text: string) => (text.trim() ? toMinor(text, baseUnit()) : null);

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
  const sales = useCoreQuery("core.invoice.list", { kind: "sale" });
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
  const [tried, setTried] = useState(false);
  const open = (sales.data ?? []).filter((i) => i.status === "posted" && i.pay_status !== "paid" && !planned.has(i.id));
  const options = open.map((i) => ({
    value: i.id,
    label: `${i.number} · ${i.party_name} · ${money.full({ unit: i.total.unit, minor: intStr(String(BigInt(i.total.minor) - BigInt(i.paid.minor))) })}`,
  }));
  const parts = Number(toCount(count) ?? 0);
  const required = t("core.validation.required");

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
      <SelectField
        label={t("core.instalment.invoice")}
        value={invoice}
        onChange={setInvoice}
        options={options}
        placeholder="—"
        error={tried && !invoice ? required : errors.invoice_id}
        required
        testId="instalment-invoice"
      />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.instalment.count")}
          value={count}
          onChange={setCount}
          inputMode="numeric"
          error={tried && parts < 1 ? required : errors.count}
          required
          testId="instalment-count"
        />
        <TextField label={t("core.instalment.every_days")} value={every} onChange={setEvery} inputMode="numeric" />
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
          error={errors.interest_bp}
          testId="instalment-interest"
        />
        <TextField
          label={t("core.instalment.late_rate")}
          value={late}
          onChange={setLate}
          inputMode="decimal"
          error={errors.late_bp}
        />
        <TextField label={t("core.instalment.grace_days")} value={grace} onChange={setGrace} inputMode="numeric" />
        <TextField
          label={t("core.instalment.early_rate")}
          value={early}
          onChange={setEarly}
          inputMode="decimal"
          error={errors.early_bp}
        />
      </div>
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
  const [account, setAccount] = useState("");
  const [fee, setFee] = useState("");
  const [discount, setDiscount] = useState("");
  const now = asOf.data?.flatMap((p) => p.lines).find((l) => l.id === line.id) ?? line;
  const unit = line.amount.unit;
  const fee_minor = fee.trim() ? toMinor(fee, unit) : null;
  const discount_minor = discount.trim() ? toMinor(discount, unit) : null;
  const typed = fee_minor !== null || discount_minor !== null;
  const payable: Money = typed
    ? {
        unit,
        minor: intStr(String(BigInt(line.amount.minor) + BigInt(fee_minor ?? 0) - BigInt(discount_minor ?? 0))),
      }
    : now.payable;
  const chosen = account || accounts.data?.[0]?.id || "";

  const submit = () => {
    save.mutate(
      {
        id: line.id,
        account_id: chosen,
        date: isoDate(date || todayIso()),
        ...(fee_minor !== null ? { fee_minor } : {}),
        ...(discount_minor !== null ? { discount_minor } : {}),
      },
      {
        onSuccess: (done) => {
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
        error={errors.account_id}
        required
      />
      <TextField label={t("core.invoice.date")} value={date} onChange={setDate} type="date" error={errors.date} />
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.instalment.fee")}
          value={fee}
          onChange={setFee}
          inputMode="decimal"
          error={errors.fee_minor}
        />
        <TextField
          label={t("core.instalment.discount")}
          value={discount}
          onChange={setDiscount}
          inputMode="decimal"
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
  const plans = list.data ?? [];
  const planned = new Set(plans.filter((p) => p.status === "active").map((p) => p.invoice_id));

  return (
    <Screen
      title={t("core.nav.instalments")}
      description={t("core.instalment.description")}
      actions={
        <>
          <Button variant="outline" onClick={() => setCreditPay(true)} data-testid="credit-pay-open">
            <CreditCard aria-hidden className="size-3.5" />
            {t("gold.ppeople.credit.open")}
          </Button>
          <Button onClick={() => setCreating(true)} data-testid="instalment-add">
            <Plus aria-hidden />
            {t("core.instalment.new")}
          </Button>
        </>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
      >
        {plans.length === 0 ? (
          <p className="text-muted-foreground">{t("core.instalment.empty")}</p>
        ) : (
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
                      plan.status === "active" && plan.lines.every((l) => l.status === "open") ? "" : "ms-auto"
                    }
                    onClick={() => setTermPlan(plan)}
                  >
                    {t("core.instalment.term_doc")}
                  </Button>
                  {plan.status === "active" && plan.lines.every((l) => l.status === "open") ? (
                    <Button variant="ghost" size="sm" className="ms-auto" onClick={() => setCancelling(plan)}>
                      {t("core.instalment.cancel_plan")}
                    </Button>
                  ) : null}
                </div>
                <ol className="mt-2 flex flex-col">
                  {plan.lines.map((l) => (
                    <li key={l.id} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-t py-1">
                      <span>{fmt.number(l.seq)}</span>
                      <span>{fmt.date(l.due_date)}</span>
                      <span className="font-medium">{money.full(l.status === "paid" ? l.payable : l.amount)}</span>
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
