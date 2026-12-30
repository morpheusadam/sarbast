import { type DebtRow, intStr, type Money } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { QueryState } from "@sarbast/ui-kit";
import { useCoreQuery, useErrorText } from "../lib";
import { Screen } from "../ui";
import { type Column, CompanyLine, ListTable, RowAction } from "./kit";
import { Balance, TotalCard } from "./people";

/** Who owes the shop and whom it owes, one block per currency. */
export function ClassicDebts() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const debts = useCoreQuery("core.party.debts", {});
  const found = debts.data?.units ?? [];
  const zero: Money = { unit: baseUnit(), minor: intStr(0n) };
  const units = found.some((u) => u.unit === zero.unit)
    ? found
    : [{ unit: zero.unit, owes_us: [], owes_us_total: zero, we_owe: [], we_owe_total: zero }, ...found];

  const table = (rows: readonly DebtRow[], owes: boolean) => {
    const side = owes ? "debtors" : "creditors";
    const columns: Column<DebtRow>[] = [
      { key: "name", label: t("core.classic.name"), cell: (r) => r.name },
      {
        key: "balance",
        label: t("core.classic.people.balance"),
        cell: (r) => (
          <Balance cells={[side === "debtors" ? r.amount : { ...r.amount, minor: intStr(-BigInt(r.amount.minor)) }]} />
        ),
      },
    ];
    return (
      <section className="flex flex-col gap-2">
        <h3 className="font-semibold">{t(`core.classic.people.tab.${side === "debtors" ? "debtor" : "creditor"}`)}</h3>
        <ListTable
          rows={rows}
          columns={columns}
          rowKey={(r) => r.party_id}
          testId={side}
          empty={{ title: t(`core.classic.people.no_${side}`) }}
          actions={(r) => (
            <RowAction to={`/contacts/${r.party_id}`} name={r.name}>
              {t("core.classic.view")}
            </RowAction>
          )}
        />
      </section>
    );
  };

  return (
    <Screen title={t("core.classic.people.debts_title")} description={<CompanyLine />} testId="classic-debts">
      <QueryState pending={debts.isPending} error={debts.error ? errorText(debts.error) : null}>
        {units.map((u) => (
          <div key={u.unit} className="flex flex-col gap-4">
            <h2 className="text-h2 font-bold">{fmt.currency(u.unit)}</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <TotalCard label={t("core.classic.people.total_debtors")} amounts={[fmt.money(u.owes_us_total)]} />
              <TotalCard label={t("core.classic.people.total_creditors")} amounts={[fmt.money(u.we_owe_total)]} />
            </div>
            {table(u.owes_us, true)}
            {table(u.we_owe, false)}
          </div>
        ))}
      </QueryState>
    </Screen>
  );
}
