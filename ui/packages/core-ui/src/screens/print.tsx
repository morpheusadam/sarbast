import { type Company, decIsZero, decSub, intStr, type Invoice, type Money } from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  cn,
  DirectionalIcon,
  NativeSelect,
  PrintPortal,
  QueryState,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@sarbast/ui-kit";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, Printer } from "lucide-react";
import { useId, useState } from "react";
import { useCoreQuery, useErrorText, useMoney } from "../lib";

/** The printed page of one invoice, shared by the print screen and the preview sheet. */
export function InvoiceDocument({
  invoice: d,
  company,
  partyBalance,
  className,
}: {
  invoice: Invoice;
  company?: Company;
  /** Shown under the totals when the user asks for it. */
  partyBalance?: Money | null;
  className?: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  return (
    <article
      className={cn(
        "mx-auto flex w-full max-w-[52rem] flex-col gap-6 bg-card p-8 text-card-foreground shadow-sm print:my-0 print:max-w-none print:p-0 print:shadow-none",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-h2 font-bold">{company?.name}</h1>
          {company?.legal_name ? <p className="text-small text-muted-foreground">{company.legal_name}</p> : null}
          {company?.address ? (
            <p className="text-small">
              {company.address}
              {company.city ? ` · ${company.city}` : ""}
            </p>
          ) : null}
          {company?.phone ? (
            <p className="text-small">
              <bdi dir="ltr">{company.phone}</bdi>
            </p>
          ) : null}
          {company?.tax_id ? (
            <p className="text-caption text-muted-foreground">
              {t("core.contact.tax_id")}: <bdi dir="ltr">{company.tax_id}</bdi>
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-1 text-end">
          <p className="text-h3 font-semibold">
            {t(d.kind === "sale" ? "core.print.sale_title" : "core.print.purchase_title")}
          </p>
          <p>
            <bdi dir="ltr" className="font-medium">
              {d.number}
            </bdi>
          </p>
          <p className="text-small">
            {t("core.invoice.date")}: {fmt.date(d.date)}
          </p>
          <p className="text-small">
            {t("core.invoice.due_date")}: {fmt.date(d.due_date)}
          </p>
          {d.status !== "posted" ? (
            <p className="text-small font-semibold text-warning">{t(`core.status.${d.status}`)}</p>
          ) : null}
        </div>
      </header>
      <section>
        <p className="text-caption text-muted-foreground">
          {t(d.kind === "sale" ? "core.print.bill_to" : "core.print.bill_from")}
        </p>
        <p className="text-body font-semibold">{d.party_name}</p>
      </section>
      <table className="w-full border-collapse text-small">
        <thead>
          <tr className="border-b text-muted-foreground">
            <th className="py-2 text-start font-medium">{t("core.invoice.item")}</th>
            <th className="py-2 text-end font-medium">{t("core.invoice.qty")}</th>
            <th className="py-2 text-end font-medium">{t("core.invoice.unit_price")}</th>
            <th className="py-2 text-end font-medium">{t("core.invoice.discount")}</th>
            <th className="py-2 text-end font-medium">{t("core.invoice.line_total")}</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={`${l.item_id}-${i}`} className="border-b">
              <td className="py-2">{l.item_name}</td>
              <td className="py-2 text-end">
                <bdi dir="ltr">{fmt.number(l.qty)}</bdi> {t(`core.unit.${l.unit}`)}
              </td>
              <td className="py-2 text-end">
                <bdi dir="ltr">{money.amount(l.unit_price)}</bdi>
              </td>
              <td className="py-2 text-end">
                {decIsZero(l.discount.minor) ? null : <bdi dir="ltr">{money.amount(l.discount)}</bdi>}
              </td>
              <td className="py-2 text-end font-medium">
                <bdi dir="ltr">{money.amount(l.total)}</bdi>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ms-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1 text-small">
        <dt className="text-muted-foreground">{t("core.invoice.subtotal")}</dt>
        <dd className="text-end">
          <bdi dir="ltr">{money.amount(d.subtotal)}</bdi>
        </dd>
        {decIsZero(d.discount.minor) ? null : (
          <>
            <dt className="text-muted-foreground">{t("core.invoice.discount")}</dt>
            <dd className="text-end">
              <bdi dir="ltr">{money.amount(d.discount)}</bdi>
            </dd>
          </>
        )}
        {decIsZero(d.tax.minor) ? null : (
          <>
            <dt className="text-muted-foreground">{t("core.invoice.tax")}</dt>
            <dd className="text-end">
              <bdi dir="ltr">{money.amount(d.tax)}</bdi>
            </dd>
          </>
        )}
        <dt className="border-t pt-1 font-semibold">{t("core.invoice.total")}</dt>
        <dd className="border-t pt-1 text-end font-bold">
          <bdi dir="ltr">{money.full(d.total)}</bdi>
        </dd>
        <dt className="text-muted-foreground">{t("core.invoice.paid")}</dt>
        <dd className="text-end">
          <bdi dir="ltr">{money.amount(d.paid)}</bdi>
        </dd>
        <dt className="font-semibold">{t("core.invoice.balance")}</dt>
        <dd className="text-end font-semibold">
          <bdi dir="ltr">
            {money.amount({ unit: d.total.unit, minor: intStr(decSub(d.total.minor, d.paid.minor)) })}
          </bdi>
        </dd>
        {partyBalance ? (
          <>
            <dt className="border-t pt-1 text-muted-foreground">{t("core.print.party_balance")}</dt>
            <dd className="border-t pt-1 text-end">
              <bdi dir="ltr">{money.full(partyBalance)}</bdi>
            </dd>
          </>
        ) : null}
      </dl>
      {d.notes ? <p className="rounded-lg bg-muted/60 p-3 text-small">{d.notes}</p> : null}
      <footer className="mt-auto grid grid-cols-2 gap-8 pt-12 text-caption text-muted-foreground">
        <p className="border-t pt-2">{t("core.print.signature_seller")}</p>
        <p className="border-t pt-2">{t("core.print.signature_buyer")}</p>
      </footer>
    </article>
  );
}

const PAPERS = ["A4", "A5"] as const;
const COPIES = [1, 2, 3, 4, 5] as const;

/**
 * Print preview in a side sheet: paper, copies and the account balance. The
 * pages are also placed straight under `body`, where only they are printed.
 */
export function PrintSheet({
  open,
  onOpenChange,
  invoice,
  partyBalance,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoice: Invoice;
  partyBalance?: Money | null;
}) {
  const t = useT();
  const locale = useLocale();
  const company = useCoreQuery("core.settings.get", {}).data?.company;
  const paperId = useId();
  const copiesId = useId();
  const [paper, setPaper] = useState<(typeof PAPERS)[number]>("A4");
  const [copies, setCopies] = useState(1);
  const [withBalance, setWithBalance] = useState(false);
  const balance = withBalance ? partyBalance : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={dirOf(locale) === "rtl" ? "left" : "right"}
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="gap-3 overflow-y-auto data-[side=left]:w-full data-[side=left]:sm:max-w-2xl data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        data-testid="invoice-print-sheet"
      >
        <SheetHeader>
          <SheetTitle>{t("core.print.preview")}</SheetTitle>
          <SheetDescription>{t("core.print.pdf_hint")}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-wrap items-end gap-4 px-4">
          <label className="flex flex-col gap-1 text-small" htmlFor={paperId}>
            {t("core.print.paper")}
            <NativeSelect id={paperId} value={paper} onChange={(e) => setPaper(e.target.value === "A5" ? "A5" : "A4")}>
              {PAPERS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="flex flex-col gap-1 text-small" htmlFor={copiesId}>
            {t("core.print.copies")}
            <NativeSelect id={copiesId} value={String(copies)} onChange={(e) => setCopies(Number(e.target.value))}>
              {COPIES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </NativeSelect>
          </label>
          {partyBalance ? (
            <label className="flex items-center gap-2 text-small">
              <Checkbox checked={withBalance} onCheckedChange={(on) => setWithBalance(on === true)} />
              {t("core.print.show_balance")}
            </label>
          ) : null}
          <Button className="ms-auto" onClick={() => window.print()}>
            <Printer aria-hidden />
            {t("core.invoice.print")}
          </Button>
        </div>
        <div className="bg-muted/40 p-4">
          <InvoiceDocument invoice={invoice} company={company} partyBalance={balance} />
        </div>
      </SheetContent>
      {open ? (
        <PrintPortal>
          <style>{`@page { size: ${paper}; margin: 12mm; }`}</style>
          {COPIES.slice(0, copies).map((n) => (
            <InvoiceDocument
              key={n}
              invoice={invoice}
              company={company}
              partyBalance={balance}
              className={n < copies ? "break-after-page" : ""}
            />
          ))}
        </PrintPortal>
      ) : null}
    </Sheet>
  );
}

/** Bare A4 print preview of an invoice; the toolbar hides when printing. */
export function PrintScreen() {
  const t = useT();
  const errorText = useErrorText();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const inv = useCoreQuery("core.invoice.get", { id }, !!id);
  const settings = useCoreQuery("core.settings.get", {});
  const d = inv.data;
  const c = settings.data?.company;
  const back = d ? `${d.kind === "sale" ? "/sales" : "/purchases"}/${d.id}` : "/sales";

  return (
    <div className="min-h-dvh bg-muted/40 print:bg-background" data-testid="print-view">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b bg-background/95 px-4 py-2 print:hidden">
        <Button variant="ghost" render={<Link to={back} />}>
          <DirectionalIcon icon={ArrowLeft} mirror className="size-4" />
          {t("core.print.back")}
        </Button>
        <Button onClick={() => window.print()} disabled={!d}>
          <Printer aria-hidden />
          {t("core.invoice.print")}
        </Button>
      </div>
      <QueryState
        pending={inv.isPending}
        error={inv.error ? errorText(inv.error) : null}
        onRetry={() => inv.refetch()}
        rows={10}
      >
        {d ? <InvoiceDocument invoice={d} company={c} className="my-6" /> : null}
      </QueryState>
    </div>
  );
}
