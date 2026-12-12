import { type InstalmentPlan, intStr, type Money } from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import { PrintPortal } from "@sarbast/ui-kit";
import { useMoney } from "../lib";
import { useCompanyPrintGate } from "../print-lock";
import { FormDialog } from "../ui";

const PAGE_RULE = "@page { size: A4; margin: 15mm; }";

/** The term document of one instalment plan: schedule, total and a line for each signature. */
export function InstalmentTermDialog({ plan, onClose }: { plan: InstalmentPlan; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const askPrint = useCompanyPrintGate();
  const lines = plan.lines.filter((l) => l.status !== "void");
  const unit = lines[0]?.amount.unit ?? "USD";
  const total: Money = { unit, minor: intStr(lines.reduce((sum, l) => sum + BigInt(l.amount.minor), 0n).toString()) };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("core.instalment.term_title", { invoice: plan.invoice_number })}
      description={t("core.instalment.term_description")}
      submitLabel={t("core.instalment.term_print")}
      onSubmit={() => askPrint(() => window.print())}
      testId="instalment-term"
      wide
    >
      <p className="text-small">
        {plan.party_name} · {t("core.instalment.term_total")}:{" "}
        <strong data-testid="instalment-term-total">{money.full(total)}</strong>
      </p>
      <PrintPortal>
        <style>{PAGE_RULE}</style>
        <div dir={dirOf(locale)} className="text-[11pt] text-black">
          <h1 className="text-[16pt] font-bold">{t("core.instalment.term_title", { invoice: plan.invoice_number })}</h1>
          <p className="mt-2">
            {t("core.instalment.term_party")}: <strong>{plan.party_name}</strong>
          </p>
          <p>
            {t("core.instalment.term_date")}: {fmt.date(plan.date)}
          </p>
          <table className="mt-4 w-full border-collapse">
            <thead>
              <tr>
                <th className="border p-1 text-start">#</th>
                <th className="border p-1 text-start">{t("core.instalment.first_due")}</th>
                <th className="border p-1 text-end">{t("core.instalment.amount")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="border p-1">{fmt.number(l.seq)}</td>
                  <td className="border p-1">{fmt.date(l.due_date)}</td>
                  <td className="border p-1 text-end">
                    <bdi>{money.full(l.amount)}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="border p-1 font-bold" colSpan={2}>
                  {t("core.instalment.term_total")}
                </td>
                <td className="border p-1 text-end font-bold">
                  <bdi>{money.full(total)}</bdi>
                </td>
              </tr>
            </tfoot>
          </table>
          <div className="mt-16 grid grid-cols-2 gap-16">
            <div className="border-t pt-1">{t("core.instalment.term_sign_party")}</div>
            <div className="border-t pt-1">{t("core.instalment.term_sign_seller")}</div>
          </div>
        </div>
      </PrintPortal>
    </FormDialog>
  );
}
