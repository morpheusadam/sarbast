import type { AccountType, MoneyAccount } from "@sarbast/client-core";
import { baseUnit, useT } from "@sarbast/i18n";
import { QueryState, useToast } from "@sarbast/ui-kit";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors, useMoney } from "../lib";
import { Facts, Panel, plainAmount, Screen, SelectField, TextField, toMinor } from "../ui";
import {
  ActiveChip,
  AutoField,
  CheckField,
  type Column,
  CompanyLine,
  DeleteAction,
  FormPage,
  LinkButton,
  ListTable,
  Missing,
  PAGE_SIZE,
  RowAction,
} from "./kit";
import { NotesField, useAllRows, useCurrencyName } from "./money-common";

const CLASSES: readonly AccountType[] = ["asset", "liability", "equity", "income", "expense"];
/** How many of each the view page lists. */
const LATEST = 10;

const useBanks = () => useCoreQuery("core.money.accounts", { all: true });

const used = (a: MoneyAccount) => a.counts.moves + a.counts.payments + a.counts.expenses > 0;

function useBankDelete() {
  const t = useT();
  const remove = useCoreMutation("core.money.account_delete");
  return {
    run: (id: string) => remove.mutateAsync({ id }),
    blocked: (a: MoneyAccount) => (used(a) ? t("core.classic.banks.used") : undefined),
  };
}

export function ClassicBanks() {
  const t = useT();
  const money = useMoney();
  const errorText = useErrorText();
  const list = useBanks();
  const remove = useBankDelete();
  const [page, setPage] = useState(1);
  const rows = [...(list.data ?? [])].reverse();
  const columns: Column<MoneyAccount>[] = [
    { key: "code", label: t("core.classic.code"), cell: (a) => <bdi dir="ltr">{a.code}</bdi> },
    {
      key: "name",
      label: t("core.classic.banks.name"),
      cell: (a) => (
        <>
          {a.name}
          {a.description ? (
            <span className="block max-w-64 truncate text-caption text-muted-foreground">{a.description}</span>
          ) : null}
        </>
      ),
    },
    { key: "class", label: t("core.classic.kind"), cell: (a) => t(`core.classic.banks.${a.class}`) },
    { key: "category", label: t("core.classic.expense.category"), cell: (a) => a.category || "-" },
    { key: "balance", label: t("core.classic.banks.balance"), cell: (a) => money.full(a.balance), end: true },
    { key: "status", label: t("core.classic.status"), cell: (a) => <ActiveChip active={a.active !== false} /> },
  ];
  const add = (
    <LinkButton to="/banks/new" primary testId="bank-new">
      {t("core.classic.banks.new")}
    </LinkButton>
  );
  return (
    <Screen
      title={t("core.classic.banks.title")}
      description={<CompanyLine />}
      actions={
        <LinkButton to="/banks/new" primary testId="bank-add">
          {`+ ${t("core.classic.banks.new")}`}
        </LinkButton>
      }
      testId="classic-banks"
    >
      <QueryState pending={list.isPending} error={list.error ? errorText(list.error) : null}>
        <ListTable
          rows={rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
          columns={columns}
          rowKey={(a) => a.id}
          page={page}
          total={rows.length}
          onPage={setPage}
          testId="bank-rows"
          empty={{ title: t("core.classic.banks.empty"), hint: t("core.classic.banks.empty_hint"), action: add }}
          actions={(a) => (
            <>
              <RowAction to={`/banks/${a.id}`} name={a.name}>
                {t("core.classic.view")}
              </RowAction>
              <RowAction to={`/banks/${a.id}/edit`} name={a.name}>
                {t("core.classic.edit")}
              </RowAction>
              <DeleteAction
                name={a.name}
                run={() => remove.run(a.id)}
                blocked={remove.blocked(a)}
                done={t("core.classic.banks.deleted")}
              />
            </>
          )}
        />
      </QueryState>
    </Screen>
  );
}

export function ClassicBankNew() {
  return <BankForm />;
}

export function ClassicBankEdit() {
  const { id } = useParams({ strict: false }) as { id?: string };
  const list = useBanks();
  const found = list.data?.find((a) => a.id === id);
  return found ? <BankForm key={found.id} bank={found} /> : <Missing query={list} back="/banks" />;
}

function BankForm({ bank }: { bank?: MoneyAccount }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const save = useCoreMutation("core.money.account_save");
  const server = useFieldErrors(save.error);
  const next = useCoreQuery("core.shop.next_number", { kind: "bank" }, !bank);
  const currencies = useCoreQuery("core.currency.list", {}).data;
  const accounts = useCoreQuery("core.account.list", {}).data ?? [];
  const banks = useBanks().data ?? [];
  const currencyName = useCurrencyName();
  const [name, setName] = useState(bank?.name ?? "");
  const [kind, setKind] = useState<AccountType>(bank?.class ?? "asset");
  const [category, setCategory] = useState(bank?.category ?? "");
  const [unit, setUnit] = useState(bank?.balance.unit ?? baseUnit());
  const start = bank ? plainAmount(bank.balance) : "0";
  const [balance, setBalance] = useState(start);
  const [active, setActive] = useState(bank?.active !== false);
  const [description, setDescription] = useState(bank?.description ?? "");
  const [tried, setTried] = useState(false);

  // the old program's categories live on as the names of the expense accounts
  const categories = [
    ...new Set(
      [
        ...accounts.filter((a) => a.type === "expense" && !a.is_group && !a.system).map((a) => a.name),
        ...banks.map((b) => b.category),
      ].filter(Boolean),
    ),
  ];
  const listed = (Array.isArray(currencies) ? currencies : []).filter((c) => c.active);
  const units = [...new Set([baseUnit(), ...listed.map((c) => c.code), unit])];
  const minor = toMinor(balance.trim() || "0", unit);

  const submit = () => {
    setTried(true);
    if (!name.trim() || minor === null || save.isPending) return;
    const changed = bank ? balance.trim() !== start : minor !== "0";
    save.mutate(
      {
        id: bank?.id,
        name: name.trim(),
        kind: bank?.kind ?? "bank",
        account_no: bank?.account_no ?? "",
        branch: bank?.branch ?? "",
        active,
        class: kind,
        category,
        description: description.trim(),
        ...(bank ? {} : { unit_id: listed.find((c) => c.code === unit)?.id }),
        ...(changed ? { balance: minor } : {}),
      },
      {
        onSuccess: (done) => {
          toast.add({
            title: t(bank ? "core.classic.banks.updated" : "core.classic.banks.created"),
            type: "success",
          });
          void navigate({ to: `/banks/${done.id}` });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormPage
      title={t(bank ? "core.classic.banks.edit_title" : "core.classic.banks.new")}
      submitLabel={t(bank ? "core.classic.banks.update" : "core.classic.banks.submit")}
      cancelTo={bank ? `/banks/${bank.id}` : "/banks"}
      pending={save.isPending}
      onSubmit={submit}
      testId="bank-form"
    >
      <AutoField
        label={t("core.classic.banks.code")}
        value={bank?.code ?? next.data?.number}
        hint={t("core.classic.auto_hint")}
      />
      <TextField
        label={t("core.classic.banks.name")}
        value={name}
        onChange={setName}
        required
        autoFocus
        noExample
        error={(tried && !name.trim() ? t("core.validation.required") : null) ?? server.name}
        testId="bank-name"
      />
      <SelectField
        label={t("core.classic.banks.kind")}
        value={kind}
        onChange={(v) => setKind(v as AccountType)}
        options={CLASSES.map((c) => ({ value: c, label: t(`core.classic.banks.${c}`) }))}
        required
        testId="bank-class"
      />
      <SelectField
        label={t("core.classic.expense.category_optional")}
        value={category}
        onChange={setCategory}
        placeholder={t("core.classic.expense.choose_category")}
        options={categories.map((c) => ({ value: c, label: c }))}
        testId="bank-category"
      />
      <div className="flex flex-col gap-1">
        {bank ? (
          <AutoField label={t("core.classic.currency")} value={currencyName(unit)} />
        ) : (
          <SelectField
            label={t("core.classic.currency")}
            value={unit}
            onChange={setUnit}
            options={units.map((u) => ({ value: u, label: currencyName(u) }))}
            required
            testId="bank-currency"
          />
        )}
        <p className="text-caption text-muted-foreground">{t("core.classic.banks.currency_hint")}</p>
      </div>
      <TextField
        label={t(bank ? "core.classic.banks.balance" : "core.classic.banks.opening")}
        value={balance}
        onChange={setBalance}
        inputMode="decimal"
        dir="ltr"
        signed
        noExample
        history={false}
        error={(tried && minor === null ? t("core.validation.number") : null) ?? server.balance}
        testId="bank-balance"
      />
      <CheckField label={t("core.classic.banks.active")} checked={active} onChange={setActive} />
      <NotesField label={t("core.classic.description")} value={description} onChange={setDescription} />
    </FormPage>
  );
}

/** A short list on the view page: what it was and how much. */
function Latest({ title, rows }: { title: string; rows: { key: string; label: string; amount: string }[] }) {
  if (!rows.length) return null;
  return (
    <Panel title={title}>
      <ul className="flex flex-col divide-y">
        {rows.map((r) => (
          <li key={r.key} className="flex justify-between gap-3 py-2">
            <span>{r.label}</span>
            <bdi dir="ltr" className="tabular-nums">
              {r.amount}
            </bdi>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function ClassicBank() {
  const t = useT();
  const money = useMoney();
  const navigate = useNavigate();
  const remove = useBankDelete();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const list = useBanks();
  const bank = list.data?.find((a) => a.id === id);
  const ledger = bank?.ledger_id ?? "";
  const moves =
    useCoreQuery("core.ledger.page", { account_id: ledger, latest: true, limit: LATEST }, ledger !== "").data?.rows ??
    [];
  const payments = useCoreQuery("core.money.page", { account_id: id, limit: LATEST }).data?.rows ?? [];
  const expenses = useAllRows("core.expense.page", { kind: "expense" }).data ?? [];
  if (!bank) return <Missing query={list} back="/banks" />;
  return (
    <Screen
      title={bank.name}
      description={t("core.classic.code_line", { code: bank.code })}
      actions={
        <>
          <LinkButton to={`/banks/${id}/edit`} primary>
            {t("core.classic.edit")}
          </LinkButton>
          <DeleteAction
            name={bank.name}
            outlined
            blocked={remove.blocked(bank)}
            run={async () => {
              await remove.run(id);
              void navigate({ to: "/banks" });
            }}
            done={t("core.classic.banks.deleted")}
          />
          <LinkButton to="/banks">{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-bank"
    >
      <Panel title={bank.name}>
        <Facts
          items={[
            { label: t("core.classic.banks.name"), value: bank.name },
            { label: t("core.classic.banks.code"), value: <bdi dir="ltr">{bank.code}</bdi> },
            { label: t("core.classic.banks.kind"), value: t(`core.classic.banks.${bank.class}`) },
            { label: t("core.classic.banks.balance"), value: money.full(bank.balance) },
            ...(bank.category ? [{ label: t("core.classic.expense.category"), value: bank.category }] : []),
            { label: t("core.classic.status"), value: <ActiveChip active={bank.active !== false} /> },
            ...(bank.description ? [{ label: t("core.classic.description"), value: bank.description }] : []),
          ]}
        />
      </Panel>
      <Panel title={t("core.classic.banks.stats")}>
        <Facts
          items={[
            { label: t("core.classic.banks.moves"), value: bank.counts.moves },
            { label: t("core.classic.banks.payments"), value: bank.counts.payments },
            { label: t("core.classic.banks.expenses"), value: bank.counts.expenses },
          ]}
        />
      </Panel>
      <Latest
        title={t("core.classic.banks.last_moves")}
        rows={[...moves].reverse().map((m, i) => {
          const debit = BigInt(m.debit.minor) !== 0n;
          return {
            key: `${m.doc_no}-${i}`,
            label: t(debit ? "core.classic.banks.debit" : "core.classic.banks.credit"),
            amount: money.full(m.own ?? (debit ? m.debit : m.credit)),
          };
        })}
      />
      <Latest
        title={t("core.classic.banks.last_payments")}
        rows={payments
          .filter((p) => p.status === "posted")
          .map((p) => ({ key: p.id, label: p.number, amount: money.full(p.amount) }))}
      />
      <Latest
        title={t("core.classic.banks.last_expenses")}
        rows={expenses
          .filter((e) => e.cash_id === id)
          .slice(0, LATEST)
          .map((e) => ({ key: e.id, label: e.number, amount: money.full(e.amount) }))}
      />
    </Screen>
  );
}
