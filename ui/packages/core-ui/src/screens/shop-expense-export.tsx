/** Every expense the filters show, as a spreadsheet file: the list on screen is only one page of it. */
import { CapabilityError, type ShopExpenseQuery, type ShopExpenseRow, useCoreClient } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, downloadCsv, useToast } from "@sarbast/ui-kit";
import { Download } from "lucide-react";
import { useState } from "react";
import { useErrorText, useMoney } from "../lib";

/** The most one call of the list gives. */
const STEP = 200;

export function ExportExpensesButton({ query, disabled }: { query: ShopExpenseQuery; disabled: boolean }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useCoreClient();
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    const rows: ShopExpenseRow[] = [];
    let count = 1;
    while (rows.length < count) {
      const got = await client.call("core.expense.page", { ...query, limit: STEP, offset: rows.length });
      if (!got.ok) {
        toast.add({ title: errorText(new CapabilityError(got.error)), type: "error" });
        setBusy(false);
        return;
      }
      if (got.value.rows.length === 0) break;
      rows.push(...got.value.rows);
      count = got.value.count;
    }
    downloadCsv("expenses", [
      [
        t("core.invoice.date"),
        t("core.expense.shop.category"),
        t("core.expense.shop.for_what"),
        t("core.money.amount"),
        t("core.expense.shop.paid_from"),
        t("core.expense.shop.method"),
        t("core.expense.shop.receipt_no"),
        t("core.expense.shop.item"),
        t("core.expense.shop.note"),
      ],
      ...rows.map((r) => [
        fmt.date(r.date),
        r.account_name,
        r.reason,
        money.full(r.amount),
        r.cash_name || r.party_name,
        r.method ? t(`core.method.${r.method}`) : "",
        r.receipt_no,
        r.item_name,
        r.note,
      ]),
    ]);
    setBusy(false);
  };

  return (
    <Button variant="outline" onClick={() => void save()} disabled={disabled || busy} data-testid="expense-export">
      <Download aria-hidden />
      {t("core.expense.shop.export")}
    </Button>
  );
}
