import type { MoneyAccount } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { Plus } from "lucide-react";
import { useState } from "react";
import { SelectField, TextField } from "../ui";

const SELLER = "seller";

/** Freight, duty and the like of a purchase: one amount, and who it was paid to. */
export function ShopExtra({
  value,
  onValue,
  from,
  onFrom,
  docUnit,
  accounts,
  error,
}: {
  value: string;
  onValue: (value: string) => void;
  /** "" = the seller is owed it; else the account that paid somebody else. */
  from: string;
  onFrom: (from: string) => void;
  docUnit: string;
  accounts: readonly MoneyAccount[];
  error: string | null;
}) {
  const t = useT();
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  if (!open && !value)
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={() => setOpen(true)}
        data-testid="invoice-extra-add"
      >
        <Plus aria-hidden />
        {t("core.shop.extra_add")}
      </Button>
    );
  // another currency cannot pay it: the cost is booked in the books' own
  const own = accounts.filter((a) => a.balance.unit === baseUnit() && !a.hide_in_vouchers);
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid="invoice-extra">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <TextField
          label={`${t("core.shop.extra_amount")} (${fmt.currency(from ? baseUnit() : docUnit)})`}
          value={value}
          onChange={onValue}
          inputMode="decimal"
          dir="ltr"
          history={false}
          error={error}
          testId="invoice-extra-amount"
        />
        <SelectField
          label={t("core.shop.extra_from")}
          value={from || SELLER}
          onChange={(v) => onFrom(v === SELLER ? "" : v)}
          options={[
            { value: SELLER, label: t("core.shop.extra_seller") },
            ...own.map((a) => ({ value: a.id, label: a.name })),
          ]}
          testId="invoice-extra-from"
        />
      </div>
      <p className="text-caption text-muted-foreground">{t("core.shop.extra_hint")}</p>
    </div>
  );
}
