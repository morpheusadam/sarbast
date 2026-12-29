/** Every expense the filters show, as a spreadsheet file: the list on screen is only one page of it. */
import { CapabilityError, type ShopExpenseQuery, type ShopExpenseRow, useCoreClient } from "@sarbast/client-core";
import { useLocale, useT } from "@sarbast/i18n";
import { Button, downloadXlsx, useToast, type XlsxCell } from "@sarbast/ui-kit";
import { Download } from "lucide-react";
import { useState } from "react";
import { useErrorText } from "../lib";
import { plainAmount } from "../ui";

/** The most one call of the list gives. */
const STEP = 200;

export function ExportExpensesButton({ query, disabled }: { query: ShopExpenseQuery; disabled: boolean }) {
  const t = useT();
  const locale = useLocale();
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
    // ISO dates and numeric cells, so the spreadsheet can sort and add them up.
    downloadXlsx(
      "expenses",
      [
        [
          t("core.invoice.date"),
          t("core.expense.shop.category"),
          t("core.expense.shop.for_what"),
          t("core.money.amount"),
          t("core.money.currency"),
          t("core.expense.shop.paid_from"),
          t("core.expense.shop.method"),
          t("core.expense.shop.receipt_no"),
          t("core.expense.shop.item"),
          t("core.expense.shop.note"),
        ],
        ...rows.map((r): XlsxCell[] => [
          r.date,
          r.account_name,
          r.reason,
          { number: plainAmount(r.amount) },
          r.amount.unit,
          r.cash_name || r.party_name,
          r.method ? t(`core.method.${r.method}`) : "",
          r.receipt_no,
          r.item_name,
          r.note,
        ]),
      ],
      { rtl: locale !== "en" && locale !== "tr" && locale !== "fr" /* fa, ckb, ar */ },
    );
    setBusy(false);
  };

  return (
    <Button variant="outline" onClick={() => void save()} disabled={disabled || busy} data-testid="expense-export">
      <Download aria-hidden />
      {t("core.expense.shop.export")}
    </Button>
  );
}
