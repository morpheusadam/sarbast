import { isoDate, type MoneyAccount } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useMoney } from "../lib";
import { FxRateBlock, NO_FX, type FxState } from "../fx";
import { baseEquivalent } from "../fx-math";
import { amountError, Panel, Screen, TextField, toMinor } from "../ui";

const REST = [
  { to: "/items", key: "core.shop.opening.goods" },
  { to: "/contacts", key: "core.shop.opening.people" },
  { to: "/cheques", key: "core.shop.opening.cheques" },
] as const;

/** A shop's first day: the money in each drawer and bank account, and where the rest is entered. */
export function ShopOpening() {
  const t = useT();
  const accounts = useCoreQuery("core.money.accounts", {});
  return (
    <Screen title={t("core.shop.opening.title")} description={t("core.shop.opening.hint")} testId="shop-opening">
      {(accounts.data ?? []).map((a) => (
        <Box key={a.id} account={a} />
      ))}
      <Panel>
        <div className="flex flex-col gap-2">
          <p className="font-semibold">{t("core.shop.opening.also")}</p>
          <div className="flex flex-wrap gap-2">
            {REST.map((r) => (
              <Button key={r.to} variant="outline" className="min-h-11" render={<Link to={r.to} />}>
                {t(r.key)}
              </Button>
            ))}
          </div>
        </div>
      </Panel>
    </Screen>
  );
}

function Box({ account }: { account: MoneyAccount }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [fx, setFx] = useState<FxState>(NO_FX);
  const [problem, setProblem] = useState<ReturnType<typeof amountError>>(null);
  const post = useCoreMutation("core.opening.post");
  const code = account.balance.unit;
  const foreign = code !== baseUnit();

  const save = () => {
    const bad = amountError(amount, code) ?? (foreign && !fx.rate ? "core.error.money.rate_missing" : null);
    setProblem(bad);
    const minor = bad ? null : toMinor(amount, code);
    if (minor === null) return;
    const worth = foreign ? baseEquivalent(BigInt(minor), code, fx.rate, baseUnit()) : null;
    post.mutate(
      {
        date: isoDate(todayIso()),
        memo: t("core.shop.opening.memo", { name: account.name }),
        kind: "opening",
        lines: [
          {
            account_id: account.id,
            amount_minor: minor,
            ...(worth === null ? {} : { base_minor: String(worth) as typeof minor }),
          },
        ],
      },
      {
        onSuccess: () => {
          setAmount("");
          toast.add({ title: t("core.shop.opening.saved"), type: "success" });
        },
      },
    );
  };

  return (
    <Panel testId="shop-opening-box">
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-semibold">{account.name}</p>
          <p className="text-small text-muted-foreground" data-testid="shop-opening-now">
            {t("core.shop.opening.now", { amount: money.full(account.balance) })}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            className="min-w-0 grow"
            label={`${t("core.shop.opening.amount")} (${fmt.currency(code)})`}
            value={amount}
            onChange={setAmount}
            inputMode="decimal"
            entry="money"
            error={problem ? t(problem) : undefined}
            testId="shop-opening-amount"
          />
          <Button type="submit" className="min-h-11" disabled={post.isPending} data-testid="shop-opening-save">
            {t("core.common.save")}
          </Button>
        </div>
        {foreign && amount.trim() ? (
          <FxRateBlock unit={code} date={isoDate(todayIso())} amount={amount} value={fx} onChange={setFx} />
        ) : null}
      </form>
    </Panel>
  );
}
