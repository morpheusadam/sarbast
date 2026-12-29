import { useT } from "@sarbast/i18n";
import { Button, QueryState } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { useCoreQuery, useErrorText } from "../lib";
import { Panel, Screen } from "../ui";
import { MoneyEntries, OpeningBox } from "./shop-money-entries";

const REST = [
  { to: "/items", key: "core.shop.opening.goods" },
  { to: "/contacts", key: "core.shop.opening.people" },
  { to: "/cheques", key: "core.shop.opening.cheques" },
] as const;

/** A shop's first day: the money in each drawer and bank account, and where the rest is entered. */
export function ShopOpening() {
  const t = useT();
  const accounts = useCoreQuery("core.money.accounts", {});
  const errorText = useErrorText();
  return (
    <Screen title={t("core.shop.opening.title")} description={t("core.shop.opening.hint")} testId="shop-opening">
      <QueryState
        pending={accounts.isPending}
        error={accounts.error ? errorText(accounts.error) : null}
        onRetry={() => accounts.refetch()}
        rows={2}
      >
        {(accounts.data ?? []).map((a) => (
          <OpeningBox key={a.id} account={a} />
        ))}
      </QueryState>
      <MoneyEntries />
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
