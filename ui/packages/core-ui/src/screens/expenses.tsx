import { type ExpenseKind, type ExpenseRow, isoDate, type Money } from "@sarbast/client-core";
import { baseUnit as baseUnitCode, minorToDecimal, useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  lastOr,
  QueryState,
  StatusChip,
  TemplateMenu,
  useFormTemplates,
  useToast,
  writeLast,
} from "@sarbast/ui-kit";
import { ListPlus, ListTree, Plus } from "lucide-react";
import { useState } from "react";
import { useShop } from "../shop";
import { ShopExpenses } from "./shop-expenses";
import {
  todayIso,
  useCoreMutation,
  useCoreQuery,
  useErrorText,
  useFieldErrors,
  useListNames,
  useMoney,
  workingDate,
} from "../lib";
import {
  amountError,
  FormDialog,
  Panel,
  plainAmount,
  ReasonDialog,
  Screen,
  SelectField,
  TextField,
  toMinor,
} from "../ui";
import { MasterDialog, useFormKeys } from "./master-lists";
import { CurrencyChip, FxRateBlock, NO_FX, type FxState, useDocCurrencies, useTypedBase } from "../fx";
import { QuickParty } from "./quick-party";
import { useAltT, useTemplateLabels } from "./template-hotkey";

const KINDS: readonly ExpenseKind[] = ["expense", "income"];

/** Posted amounts added up per reason, in the base currency; the biggest first. */
function byReason(rows: readonly ExpenseRow[], kind: ExpenseKind): { reason: string; total: Money }[] {
  const totals = new Map<string, bigint>();
  let unit = "";
  for (const r of rows) {
    if (r.kind !== kind || r.status !== "posted") continue;
    unit = r.base.unit;
    totals.set(r.reason, (totals.get(r.reason) ?? 0n) + BigInt(r.base.minor));
  }
  return [...totals]
    .sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0))
    .map(([reason, minor]) => ({ reason, total: { unit, minor: String(minor) as Money["minor"] } }));
}

function ExpenseDialog({ onClose, initial }: { onClose: () => void; initial?: ExpenseRow }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.money.accounts", {});
  const chart = useCoreQuery("core.account.list", {});
  const currencies = useCoreQuery("core.currency.list", {});
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const reasons = useListNames("expense_reason");
  const save = useCoreMutation("core.expense.save");
  const errors = useFieldErrors(save.error);
  const settings = useCoreQuery("core.settings.get", {});
  const accountList = accounts.data ?? [];
  const docCurrencies = useDocCurrencies(accountList);
  const [kind, setKind] = useState<ExpenseKind>(
    initial?.kind ?? (lastOr("expense.kind", KINDS, "expense") as ExpenseKind),
  );
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [picked, setAccount] = useState<string | null>(null);
  const [curPick, setCurPick] = useState("");
  // smart default: a copied cost keeps its box; a new one starts on the box used last, then the company cash box
  const startAccount = (() => {
    if (initial) return accountList.find((a) => a.name === initial.cash_name)?.id ?? "";
    const last = lastOr(
      "expense.account",
      accountList.map((a) => a.id),
      "",
    );
    if (last) return last;
    const box = settings.data?.company?.default_cash_box?.trim().toLowerCase();
    const named = box ? accountList.find((a) => a.kind === "cash" && a.name.trim().toLowerCase() === box) : undefined;
    return (named ?? accountList.find((a) => a.kind === "cash"))?.id ?? "";
  })();
  const account = picked ?? startAccount;
  const [amount, setAmount] = useState(initial ? plainAmount(initial.amount) : "");
  const [baseAmount, setBaseAmount] = useState("");
  const [fx, setFx] = useState<FxState>(NO_FX);
  const { typedBase, mayFill, changeFx } = useTypedBase(fx, setFx);
  const [party, setParty] = useState("");
  const [date, setDate] = useState<string>(initial?.date ?? workingDate());
  const [ledger, setLedger] = useState("");
  const [note, setNote] = useState(initial?.note ?? "");
  const [tried, setTried] = useState(false);
  const [reasonsOpen, setReasonsOpen] = useState(false);
  type ExpenseTemplate = {
    kind: ExpenseKind;
    reason: string;
    account: string;
    amount: string;
    ledger: string;
    note: string;
  };
  const tpl = useFormTemplates<ExpenseTemplate>("expense");
  const tplLabels = useTemplateLabels();
  useAltT("expense-templates");
  const [headingsOpen, setHeadingsOpen] = useState(false);
  const allLists = useCoreQuery("core.list.list", {});
  const headings = (allLists.data ?? []).filter((x) => x.kind === "expense_heading");

  const baseUnit = (currencies.data ?? []).find((c) => c.base)?.code ?? baseUnitCode();
  const cash = (accounts.data ?? []).find((a) => a.id === account);
  const unit = cash?.balance.unit ?? (curPick || baseUnit);
  const foreign = unit !== baseUnit;
  const required = t("core.validation.required");
  // One place for the same thing: a chosen heading names the cost when the reason is left empty.
  const headName = (chart.data ?? []).find((a) => a.id === ledger)?.name ?? "";
  const why = reason.trim() || headName;
  const wrong = (text: string, u: string) => {
    const key = amountError(text, u);
    return key ? t(key) : null;
  };
  // Heads a cost can be posted to: same rule for the ledger select and the reason-to-head master.
  const headOptions = (chart.data ?? [])
    .filter(
      (a) =>
        a.type === kind &&
        !a.is_group &&
        a.active !== false &&
        // posting accounts of other documents (cost of sales, purchases...) are not cost heads
        !(kind === "expense" && a.system && a.key !== "general_expense"),
    )
    .map((a) => ({ value: a.id, label: a.name }));
  // Tahesab TSARFASLHA: a reason that has a saved head fills the empty head by itself.
  const changeReason = (v: string) => {
    setReason(v);
    if (ledger) return;
    const key = v.trim().toLowerCase();
    const hit = headings.find((h) => h.name.trim().toLowerCase() === key);
    if (hit && headOptions.some((o) => o.value === hit.note)) setLedger(hit.note);
  };

  const submit = () => {
    setTried(true);
    if (!why || (!account && !party) || wrong(amount, unit) || (foreign && wrong(baseAmount, baseUnit))) return;
    save.mutate(
      {
        kind,
        reason: why,
        ...(account ? { account_id: account } : party ? { party_id: party, ...(foreign ? { unit } : {}) } : {}),
        amount_minor: toMinor(amount, unit)!,
        ...(foreign ? { base_minor: toMinor(baseAmount, baseUnit)! } : {}),
        date: isoDate(date || todayIso()),
        ...(ledger ? { ledger_account_id: ledger } : {}),
        note: note.trim(),
      },
      {
        onSuccess: (done) => {
          writeLast("expense.kind", kind);
          if (account) writeLast("expense.account", account);
          toast.add({ title: t("core.expense.saved", { number: done.number }), type: "success" });
          onClose();
        },
      },
    );
  };

  // Tahesab F6 = save; paused while a master list sits on top (it has its own F6).
  useFormKeys(reasonsOpen || headingsOpen ? {} : { F6: submit });

  return (
    <>
      <FormDialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={t("core.expense.new")}
        submitLabel={t("core.common.save")}
        pending={save.isPending}
        onSubmit={submit}
        testId="expense-new"
      >
        <div className="flex justify-end">
          <TemplateMenu<ExpenseTemplate>
            labels={tplLabels}
            templates={tpl.templates}
            today={isoDate(date)}
            canSave={!!why}
            onApply={(x) => {
              tpl.touch(x.id, isoDate(date));
              setKind(x.payload.kind);
              setReason(x.payload.reason);
              setAccount(x.payload.account);
              setAmount(x.payload.amount);
              setLedger(x.payload.ledger);
              setNote(x.payload.note);
              toast.add({ title: t("core.template.applied"), type: "info" });
            }}
            onSave={(name, every) =>
              tpl.save(name, { kind, reason, account, amount, ledger, note }, every, isoDate(date))
            }
            onRemove={tpl.remove}
            testId="expense-templates"
          />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <SelectField
            label={t("core.expense.kind")}
            value={kind}
            onChange={(v) => {
              setKind(v as ExpenseKind);
              setLedger("");
            }}
            options={KINDS.map((k) => ({ value: k, label: t(`core.expense.${k}`) }))}
            testId="expense-kind"
          />
          <div className="flex flex-col items-start gap-1">
            <TextField
              label={t("core.expense.reason")}
              value={reason}
              onChange={changeReason}
              suggestions={reasons}
              example={t("core.cua.ex.reason")}
              error={tried && !why ? required : errors.reason}
              required={!headName}
              className="w-full"
              testId="expense-reason"
            />
            <div className="flex flex-wrap gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setReasonsOpen(true)}
                data-testid="expense-reasons-open"
              >
                <ListPlus aria-hidden className="size-3.5" />
                {t("gold.ppeople.reason.open")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setHeadingsOpen(true)}
                data-testid="expense-headings-open"
              >
                <ListTree aria-hidden className="size-3.5" />
                {t("gold.ppeople.heading.open")}
              </Button>
            </div>
          </div>
          <SelectField
            label={t("core.expense.paid_from")}
            value={account}
            onChange={(v) => {
              setAccount(v);
              if (v) setParty("");
            }}
            options={accountList.map((a) => ({
              value: a.id,
              label: `${a.name} · ${fmt.currency(a.balance.unit)}`,
            }))}
            searchable
            placeholder="—"
            error={tried && !account && !party ? required : errors.account_id}
            required={!party}
            testId="expense-cash"
          />
          <div className="flex flex-col items-start gap-1">
            <SelectField
              label={t("core.expense.on_credit_party")}
              value={party}
              onChange={(v) => {
                setParty(v);
                if (v) setAccount("");
              }}
              options={[
                { value: "", label: "—" },
                ...(parties.data ?? []).map((p) => ({ value: p.id, label: p.name })),
              ]}
              searchable
              placeholder="—"
              testId="expense-party"
            />
            <QuickParty onCreated={setParty} />
          </div>
          <div className="flex items-end gap-2">
            <TextField
              className="min-w-0 flex-1"
              label={`${t("core.money.amount")} (${unit})`}
              value={amount}
              onChange={setAmount}
              inputMode="decimal"
              entry="money"
              example={t("core.cua.ex.amount")}
              error={tried ? wrong(amount, unit) : errors.amount}
              required
              testId="expense-amount"
            />
            <CurrencyChip
              units={docCurrencies}
              value={unit}
              label={t("core.fx.currency")}
              onChange={(u) => {
                setCurPick(u);
                changeFx(NO_FX);
                setBaseAmount("");
                const same =
                  accountList.find((a) => a.balance.unit === u && a.kind === "cash") ??
                  accountList.find((a) => a.balance.unit === u);
                setAccount(same && !party ? same.id : "");
              }}
            />
          </div>
          {foreign ? (
            <div className="flex flex-col gap-2">
              <FxRateBlock
                unit={unit}
                date={isoDate(date || todayIso())}
                amount={amount}
                value={fx}
                onChange={changeFx}
                onBase={(minor) =>
                  minor !== null && mayFill() && setBaseAmount(minorToDecimal(minor.toString(), baseUnit))
                }
              />
            </div>
          ) : null}
          {foreign ? (
            <TextField
              example={t("core.cua.ex.amount")}
              label={`${t("core.expense.base_amount")} (${baseUnit})`}
              value={baseAmount}
              onChange={(v) => {
                typedBase(v);
                setBaseAmount(v);
              }}
              inputMode="decimal"
              entry="money"
              error={tried ? wrong(baseAmount, baseUnit) : errors.base_minor}
              required
            />
          ) : null}
          <TextField
            label={t("core.invoice.date")}
            value={date}
            onChange={setDate}
            warnDate
            type="date"
            error={errors.date}
          />
          <SelectField
            label={t("core.expense.account")}
            value={ledger}
            onChange={setLedger}
            options={[{ value: "", label: t("core.expense.account_default") }, ...headOptions]}
            searchable
            placeholder={t("core.expense.account_default")}
            error={errors.ledger_account_id}
            testId="expense-ledger"
          />
          <TextField label={t("core.expense.note")} value={note} onChange={setNote} example={t("core.example.memo")} />
        </div>
        {save.error ? (
          <p role="alert" className="text-small text-destructive">
            {errorText(save.error)}
          </p>
        ) : null}
      </FormDialog>
      {reasonsOpen ? (
        <MasterDialog
          kind="expense_reason"
          title={t("gold.ppeople.reason.title")}
          addTitle={t("gold.ppeople.reason.add")}
          nameLabel={t("gold.ppeople.reason.name")}
          deleteKey="F3"
          onClose={() => setReasonsOpen(false)}
          testId="expense-reasons"
        />
      ) : null}
      {headingsOpen ? (
        <MasterDialog
          kind="expense_heading"
          title={t("gold.ppeople.heading.title")}
          addTitle={t("gold.ppeople.heading.add")}
          nameLabel={t("gold.ppeople.reason.name")}
          pick={{ label: t("gold.ppeople.heading.head"), options: headOptions }}
          deleteKey="F2"
          onClose={() => setHeadingsOpen(false)}
          testId="expense-headings"
        />
      ) : null}
    </>
  );
}

/** Costs and other income by reason: entry, totals and the list; a mistake is reversed, never edited. */
export function ExpensesScreen() {
  return useShop() ? <ShopExpenses /> : <ExpenseBook />;
}

function ExpenseBook() {
  const money = useMoney();
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const list = useCoreQuery("core.expense.list", {
    ...(from ? { from: isoDate(from) } : {}),
    ...(to ? { to: isoDate(to) } : {}),
  });
  const reverse = useCoreMutation("core.journal.reverse");
  const [creating, setCreating] = useState(false);
  const [voiding, setVoiding] = useState<ExpenseRow | null>(null);
  const [correcting, setCorrecting] = useState<ExpenseRow | null>(null);
  const [copy, setCopy] = useState<ExpenseRow | null>(null);
  const rows = list.data ?? [];

  const columns: DataColumn<ExpenseRow>[] = [
    {
      id: "date",
      header: t("core.invoice.date"),
      cell: (r) => fmt.date(r.date),
      sortValue: (r) => r.date,
      exportText: (r) => r.date,
    },
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => <bdi dir="ltr">{r.number}</bdi>,
      exportText: (r) => r.number,
    },
    { id: "kind", header: t("core.expense.kind"), cell: (r) => t(`core.expense.${r.kind}`), exportText: (r) => r.kind },
    {
      id: "reason",
      header: t("core.expense.reason"),
      cell: (r) => r.reason,
      sortValue: (r) => r.reason,
      exportText: (r) => r.reason,
    },
    { id: "cash", header: t("core.expense.paid_from"), cell: (r) => r.cash_name, exportText: (r) => r.cash_name },
    { id: "note", header: t("core.expense.note"), cell: (r) => r.note, exportText: (r) => r.note },
    {
      id: "amount",
      header: t("core.money.amount"),
      cell: (r) => <Amount value={money.amount(r.amount)} />,
      sortValue: (r) => BigInt(r.amount.minor),
      exportText: (r) => r.amount.minor,
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) =>
        r.status === "reversed" ? (
          <StatusChip tone="loss">{t("core.expense.reversed")}</StatusChip>
        ) : (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${t("core.expense.reverse")} ${r.number}`}
              onClick={() => setVoiding(r)}
            >
              {t("core.expense.reverse")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${t("core.expense.correct")} ${r.number}`}
              data-testid="expense-correct"
              onClick={() => setCorrecting(r)}
            >
              {t("core.expense.correct")}
            </Button>
          </div>
        ),
      exportText: (r) => r.status,
    },
  ];

  return (
    <Screen
      title={t("core.nav.expenses")}
      description={t("core.expense.description")}
      testId="expenses"
      actions={
        <Button onClick={() => setCreating(true)} data-testid="expense-add">
          <Plus aria-hidden />
          {t("core.expense.new")}
        </Button>
      }
    >
      <div className="grid gap-4 md:grid-cols-2 xl:max-w-xl">
        <TextField label={t("core.report.from")} value={from} onChange={setFrom} type="date" />
        <TextField label={t("core.report.to")} value={to} onChange={setTo} type="date" />
      </div>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
      >
        <div className="grid gap-4 md:grid-cols-2">
          {KINDS.map((kind) => (
            <Panel key={kind} title={t(`core.expense.${kind}_totals`)} testId={`expense-totals-${kind}`}>
              <ul className="flex flex-col divide-y">
                {byReason(rows, kind).map((r) => (
                  <li key={r.reason} className="flex justify-between gap-3 py-1">
                    <span>{r.reason}</span>
                    <Amount value={money.amount(r.total)} />
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
        <DataTable
          testId="expense-table"
          viewKey="expenses"
          caption={t("core.nav.expenses")}
          columns={columns}
          rows={rows}
          rowId={(r) => r.id}
          searchText={(r) => `${r.number} ${r.reason} ${r.note} ${r.cash_name}`}
        />
      </QueryState>
      {creating ? <ExpenseDialog onClose={() => setCreating(false)} /> : null}
      {voiding ? (
        <ReasonDialog
          title={t("core.expense.reverse")}
          description={t("core.expense.reverse_description", { number: voiding.number })}
          submitLabel={t("core.expense.reverse")}
          pending={reverse.isPending}
          error={reverse.error ? errorText(reverse.error) : null}
          onClose={() => setVoiding(null)}
          onSubmit={(reason) =>
            reverse.mutate(
              { entry_id: voiding.id, date: isoDate(workingDate()), reason },
              {
                onSuccess: () => {
                  toast.add({ title: t("core.expense.reversed"), type: "success" });
                  setVoiding(null);
                },
              },
            )
          }
          testId="expense-reverse"
        />
      ) : null}
      {correcting ? (
        <ReasonDialog
          title={t("core.expense.correct")}
          description={t("core.expense.correct_description", { number: correcting.number })}
          submitLabel={t("core.expense.correct")}
          pending={reverse.isPending}
          error={reverse.error ? errorText(reverse.error) : null}
          onClose={() => setCorrecting(null)}
          onSubmit={(reason) =>
            reverse.mutate(
              { entry_id: correcting.id, date: isoDate(workingDate()), reason },
              {
                onSuccess: () => {
                  toast.add({ title: t("core.expense.reversed"), type: "success" });
                  setCopy(correcting);
                  setCorrecting(null);
                },
              },
            )
          }
          testId="expense-correct-dialog"
        />
      ) : null}
      {copy ? <ExpenseDialog initial={copy} onClose={() => setCopy(null)} /> : null}
    </Screen>
  );
}
