import type { Money, PartyStatement, StatementLine } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { FileDown } from "lucide-react";
import { useState } from "react";
import { useCustomerLink } from "../customer-link";
import { docTypeKey, useMoney, workingDate } from "../lib";
import { shareBalances } from "../share";
import { ShareLinks } from "../share-menu";
import { sheetToPdf, shareOrSave } from "../statement-pdf";

interface StatementView {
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
  to,
}: {
  statement: PartyStatement;
  view: StatementView;
  company: string;
  period: string;
  /** Last day of the chosen period, empty when it runs up to now. */
  to: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const link = useCustomerLink(statement.party.id);
  const { party } = statement;
  const today = workingDate();
  const open = shareBalances(
    statement.balances ?? [view.closing],
    view.closing,
    statement.units?.length ?? 1,
    to,
    today,
  );
  const date = fmt.date(open.date);
  const side = (m: Money) => (m.minor.startsWith("-") ? "we_owe" : "owes_us");
  const amount = (m: Money) => money.full({ ...m, minor: m.minor.replace("-", "") } as Money);
  const [first, ...more] = open.cells;
  const state = !first
    ? [t("core.people.share_text.settled", { name: party.name, date })]
    : more.length === 0
      ? [t(`core.people.share_text.${side(first)}`, { name: party.name, amount: amount(first), date })]
      : [
          t("core.people.share_text.several", { name: party.name, date }),
          ...open.cells.map((m) => t(`core.people.share_line.${side(m)}`, { amount: amount(m) })),
        ];
  const text = [...state, link ?? "", company].filter(Boolean).join("\n");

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
          ["", "", t("core.people.opening"), "", "", money.amount(view.opening)],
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
      await shareOrSave(bytes, `statement-${party.code}-${to && to < today ? to : today}.pdf`, text);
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
