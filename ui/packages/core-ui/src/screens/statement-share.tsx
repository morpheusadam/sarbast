import type { Money, PartyStatement, StatementLine } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { FileDown } from "lucide-react";
import { useState } from "react";
import { useCustomerLink } from "../customer-link";
import { docTypeKey, useMoney, workingDate } from "../lib";
import { ShareLinks } from "../share-menu";
import { sheetToPdf, shareOrSave } from "../statement-pdf";

export interface StatementView {
  opening: Money;
  closing: Money;
  debit: Money;
  credit: Money;
  lines: StatementLine[];
}

/** Sends a statement on: a ready text for the messaging apps, or the statement as a PDF. */
export function StatementShare({
  statement,
  view,
  company,
  period,
}: {
  statement: PartyStatement;
  view: StatementView;
  company: string;
  period: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const link = useCustomerLink(statement.party.id);
  const { party } = statement;
  const closing = view.closing.minor;
  const state = closing.startsWith("-") ? "we_owe" : closing === "0" ? "settled" : "owes_us";
  const amount = money.full({ ...view.closing, minor: closing.replace("-", "") } as Money);
  const text = [
    t(`core.people.share_text.${state}`, { name: party.name, amount, date: fmt.date(workingDate()) }),
    link ?? "",
    company,
  ]
    .filter(Boolean)
    .join("\n");

  const pdf = async () => {
    setBusy(true);
    try {
      const cell = (m: Money) => (m.minor === "0" ? "" : money.amount(m));
      const bytes = await sheetToPdf({
        title: [
          company,
          `${t("core.contact.statement")}: ${party.name}`,
          `${period} · ${fmt.currency(view.opening.unit)}`,
        ],
        head: [
          t("core.invoice.date"),
          t("core.invoice.number"),
          t("core.journal.memo"),
          t("core.contact.filter.owes_us"),
          t("core.contact.filter.we_owe"),
          t("core.contact.balance"),
        ],
        rows: [
          ["", "", t("core.contact.opening"), "", "", money.amount(view.opening)],
          ...view.lines.map((l) => [
            fmt.date(l.date),
            l.doc_no,
            t(docTypeKey(l.doc_type)),
            cell(l.debit),
            cell(l.credit),
            money.amount(l.balance),
          ]),
        ],
        foot: [
          t("core.people.closing"),
          "",
          "",
          money.amount(view.debit),
          money.amount(view.credit),
          money.amount(view.closing),
        ],
        rtl: document.documentElement.dir === "rtl",
        font: getComputedStyle(document.body).fontFamily,
      });
      await shareOrSave(bytes, `statement-${party.code}-${workingDate()}.pdf`, text);
    } catch {
      toast.add({ title: t("core.people.pdf_failed"), type: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden" data-testid="statement-share">
      <span className="text-muted-foreground">{t("core.people.send")}</span>
      <ShareLinks phone={party.phone} text={text} />
      <Button variant="outline" className="h-11" disabled={busy} onClick={pdf} data-testid="share-pdf">
        <FileDown aria-hidden />
        {t("core.people.share.pdf")}
      </Button>
    </div>
  );
}
