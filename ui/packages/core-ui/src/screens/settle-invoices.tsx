import type { InvoiceSummary, Money } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, cn } from "@sarbast/ui-kit";
import { useMoney } from "../lib";

/** What is still owed on an invoice, in the money it is owed in. */
export function openOf(invoice: InvoiceSummary): Money {
  const [total, paid] =
    invoice.doc_total && invoice.paid_doc ? [invoice.doc_total, invoice.paid_doc] : [invoice.total, invoice.paid];
  return { unit: total.unit, minor: String(BigInt(total.minor) - BigInt(paid.minor)) as Money["minor"] };
}

/**
 * The contact's open invoices, oldest first, each with what is left on it. The amount paid settles
 * the ticked ones in that order; with none ticked it stays on the contact's account.
 */
export function InvoicePicker({
  invoices,
  chosen,
  onChange,
}: {
  invoices: readonly InvoiceSummary[];
  chosen: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  // one amount settles invoices owed in one currency
  const first = invoices.find((i) => chosen.includes(i.id));
  const unit = first ? openOf(first).unit : null;
  const sameUnit = invoices.filter((i) => openOf(i).unit === (unit ?? openOf(i).unit));
  const corrected = chosen.filter((id) => !invoices.some((i) => i.id === id)).length;

  return (
    <fieldset className="flex flex-col gap-1 rounded-lg border p-3" data-testid="payment-invoices">
      <legend className="px-1 text-small font-semibold">{t("core.money.open_invoices")}</legend>
      <ul className="flex max-h-56 flex-col overflow-y-auto">
        {invoices.map((i) => {
          const left = openOf(i);
          const off = unit !== null && left.unit !== unit;
          return (
            <li key={i.id}>
              <label className={cn("flex min-h-touch items-center gap-3 text-small", off && "opacity-50")}>
                <input
                  type="checkbox"
                  className="size-4"
                  disabled={off}
                  checked={chosen.includes(i.id)}
                  onChange={(e) => onChange(e.target.checked ? [...chosen, i.id] : chosen.filter((id) => id !== i.id))}
                />
                <bdi dir="ltr" className="font-medium">
                  {i.number}
                </bdi>
                <span className="text-muted-foreground">{fmt.date(i.date)}</span>
                <span className="ms-auto font-medium" data-testid="payment-invoice-left">
                  {money.full(left)}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {corrected ? <p className="text-caption">{t("core.money.corrected_invoices", { n: corrected })}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-caption text-muted-foreground">
          {t(chosen.length ? "core.money.oldest_first" : "core.money.on_account")}
        </p>
        {sameUnit.length > 1 ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(sameUnit.map((i) => i.id))}>
            {t("core.money.choose_all")}
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}
