import {
  type Company,
  decIsZero,
  decSub,
  intStr,
  type Invoice,
  type Money,
  type PaymentDoc,
  type PrintSettings,
} from "@sarbast/client-core";
import { usePrintLocked } from "../print-lock";
import { baseUnit, dirOf, useDigitSet, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  cn,
  DirectionalIcon,
  NativeSelect,
  PrintPortal,
  useDevicePref,
  QueryState,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@sarbast/ui-kit";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, FileDown, Printer } from "lucide-react";
import { Fragment, type ReactNode, useId, useState } from "react";
import { flushSync } from "react-dom";
import { useCoreQuery, useErrorText, useMoney } from "../lib";
import { PaperFrame } from "../papers/frame";
import { ShopInvoiceView } from "../papers/invoice";
import { ShopPage } from "../papers/page";
import { usePrintGate } from "../print-lock";
import { savePaperAsPdf } from "../report-print";
import { useShop } from "../shop";

export const PAPERS = ["A4", "A5", "80mm"] as const;
const COPIES = [1, 2, 3, 4, 5] as const;
const PAGE_BREAK = "break-after-page";
type Paper = PrintSettings["paper"];

export const DEFAULT_PRINT: PrintSettings = {
  paper: "A4",
  copies: 1,
  auto_print: false,
  auto_print_invoices: true,
  auto_print_receipts: true,
  show_balance: false,
  show_notes: true,
  show_reference: true,
  show_signatures: true,
  show_tax_id: true,
  header_note: "",
  footer_note: "",
  lock: "",
};

/** A thermal roll has no fixed height; sheets keep their margins. */
const pageRule = (paper: Paper) =>
  paper === "80mm" ? "@page { size: 80mm auto; margin: 3mm; }" : `@page { size: ${paper}; margin: 12mm; }`;

/** Page numbers of the shop's sheets, in the digits of the app; a roll has no pages. */
function useShopPageRule() {
  const shop = useShop();
  const locale = useLocale();
  const digits = useDigitSet();
  const style = digits === "latn" ? "decimal" : locale === "fa" ? "persian" : "arabic-indic";
  return (layout: PrintSettings, copies: number) => {
    const rule = pageRule(layout.paper);
    // the count runs over everything sent to the printer, so it only makes sense for one copy
    if (!shop || layout.paper === "80mm" || copies > 1 || layout.show_page_numbers === false) return rule;
    const counters = `counter(page, ${style}) " / " counter(pages, ${style})`;
    return rule.replace("}", `@bottom-center { content: ${counters}; font-size: 8pt; } }`);
  };
}

/** One printed page: letterhead, the document's own heading and body, then the footer. */
function Page({
  layout,
  company,
  heading,
  signatures,
  className,
  children,
}: {
  layout: PrintSettings;
  company?: Company;
  heading: ReactNode;
  signatures: readonly [string, string];
  className?: string;
  children: ReactNode;
}) {
  const t = useT();
  const shop = useShop();
  const roll = layout.paper === "80mm";
  if (shop) {
    const props = { layout, company, heading, signatures, className };
    return <ShopPage {...props}>{children}</ShopPage>;
  }
  return (
    <article
      data-paper={layout.paper}
      className={cn(
        "mx-auto flex w-full flex-col bg-card text-card-foreground shadow-sm print:my-0 print:max-w-none print:p-0 print:shadow-none",
        roll ? "max-w-[20rem] gap-3 p-3 text-caption" : "max-w-[52rem] gap-6 p-8",
        className,
      )}
    >
      <header
        className={cn(
          "flex gap-4 border-b pb-4",
          roll ? "flex-col items-center gap-2 pb-2 text-center" : "flex-wrap items-start justify-between",
        )}
      >
        <div className="flex flex-col gap-1">
          <h1 className={cn("font-bold", roll ? "text-body" : "text-h2")}>{company?.name}</h1>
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
          {layout.show_tax_id && company?.tax_id ? (
            <p className="text-caption text-muted-foreground">
              {t("core.contact.tax_id")}: <bdi dir="ltr">{company.tax_id}</bdi>
            </p>
          ) : null}
          {layout.header_note ? <p className="text-small whitespace-pre-line">{layout.header_note}</p> : null}
        </div>
        <div className={cn("flex flex-col gap-1", roll ? "items-center" : "items-end text-end")}>{heading}</div>
      </header>
      {children}
      {layout.show_signatures ? (
        <footer className="mt-auto grid grid-cols-2 gap-8 pt-12 text-caption text-muted-foreground">
          <p className="border-t pt-2">{signatures[0]}</p>
          <p className="border-t pt-2">{signatures[1]}</p>
        </footer>
      ) : null}
      {layout.footer_note ? (
        <p className="text-center text-caption whitespace-pre-line text-muted-foreground">{layout.footer_note}</p>
      ) : null}
    </article>
  );
}

/** The printed page of one invoice, shared by the print screen and the preview sheet. */
export function InvoiceDocument({
  invoice: d,
  company,
  partyBalance,
  layout = DEFAULT_PRINT,
  className,
}: {
  invoice: Invoice;
  company?: Company;
  /** Shown under the totals when the user asks for it. */
  partyBalance?: Money | null;
  layout?: PrintSettings;
  className?: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const shop = useShop();
  const roll = layout.paper === "80mm";
  if (shop) {
    return <ShopInvoiceView invoice={d} company={company} layout={layout} className={className} />;
  }
  const heading = (
    <>
      <p className="text-h3 font-semibold">
        {t(
          d.kind.endsWith("_return")
            ? d.kind === "sale_return"
              ? "core.print.sale_return_title"
              : "core.print.purchase_return_title"
            : d.status === "draft" && d.kind === "sale"
              ? "core.print.proforma_title"
              : d.kind === "sale"
                ? "core.print.sale_title"
                : "core.print.purchase_title",
        )}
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
    </>
  );
  return (
    <Page
      layout={layout}
      company={company}
      heading={heading}
      signatures={[t("core.print.signature_seller"), t("core.print.signature_buyer")]}
      className={className}
    >
      <section>
        <p className="text-caption text-muted-foreground">
          {t(d.kind.startsWith("sale") ? "core.print.bill_to" : "core.print.bill_from")}
        </p>
        <p className="text-body font-semibold">{d.party_name}</p>
      </section>
      <table className={cn("w-full border-collapse", roll ? "text-caption" : "text-small")}>
        <thead>
          <tr className="border-b text-muted-foreground">
            <th className="py-2 text-start font-medium">{t("core.invoice.item")}</th>
            <th className="py-2 text-end font-medium">{t("core.invoice.qty")}</th>
            {roll ? null : <th className="py-2 text-end font-medium">{t("core.invoice.unit_price")}</th>}
            {roll ? null : <th className="py-2 text-end font-medium">{t("core.invoice.discount")}</th>}
            <th className="py-2 text-end font-medium">{t("core.invoice.line_total")}</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={`${l.item_id}-${i}`} className="border-b">
              <td className="py-2">
                {l.item_name}
                {roll ? (
                  <span className="block text-muted-foreground">
                    <bdi dir="ltr">{money.amount(l.unit_price)}</bdi>
                    {decIsZero(l.discount.minor) ? null : (
                      <>
                        {` · ${t("core.invoice.discount")} `}
                        <bdi dir="ltr">{money.amount(l.discount)}</bdi>
                      </>
                    )}
                  </span>
                ) : null}
              </td>
              <td className="py-2 text-end">
                <bdi dir="ltr">{fmt.number(l.qty)}</bdi> {t(`core.unit.${l.unit}`)}
              </td>
              {roll ? null : (
                <>
                  <td className="py-2 text-end">
                    <bdi dir="ltr">{money.amount(l.unit_price)}</bdi>
                  </td>
                  <td className="py-2 text-end">
                    {decIsZero(l.discount.minor) ? null : <bdi dir="ltr">{money.amount(l.discount)}</bdi>}
                  </td>
                </>
              )}
              <td className="py-2 text-end font-medium">
                <bdi dir="ltr">{money.amount(l.total)}</bdi>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl
        className={cn("ms-auto grid w-full grid-cols-2 gap-x-4 gap-y-1", roll ? "text-caption" : "max-w-xs text-small")}
      >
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
            {money.amount({
              unit: d.total.unit,
              minor: intStr(decSub(d.total.minor, d.paid.minor)),
            })}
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
      {d.receiver_name ? (
        <p className="text-small">
          {t("core.invoice.receiver_name")}: {d.receiver_name}
        </p>
      ) : null}
      {layout.show_notes && d.notes ? <p className="rounded-lg bg-muted/60 p-3 text-small">{d.notes}</p> : null}
    </Page>
  );
}

/** The slip of one receipt, payment or transfer. */
export function ReceiptDocument({
  doc: d,
  company,
  partyBalance,
  layout = DEFAULT_PRINT,
  className,
}: {
  doc: PaymentDoc;
  company?: Company;
  partyBalance?: Money | null;
  layout?: PrintSettings;
  className?: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const [rateLine] = useDevicePref<boolean>("docPrint.rateLine", true);
  const heading = (
    <>
      <p className="text-h3 font-semibold">{t(`core.doc_type.${d.kind}`)}</p>
      <p>
        <bdi dir="ltr" className="font-medium">
          {d.number}
        </bdi>
      </p>
      <p className="text-small">
        {t("core.invoice.date")}: {fmt.date(d.date)}
      </p>
      {d.status !== "posted" ? (
        <p className="text-small font-semibold text-warning">{t(`core.status.${d.status}`)}</p>
      ) : null}
    </>
  );
  return (
    <Page
      layout={layout}
      company={company}
      heading={heading}
      signatures={[t("core.print.signature_cashier"), t("core.print.signature_party")]}
      className={className}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-small">
        {d.party_name ? (
          <>
            <dt className="text-muted-foreground">{t("core.money.party")}</dt>
            <dd className="font-semibold">{d.party_name}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">{t("core.money.account")}</dt>
        <dd>{d.account_name}</dd>
        <dt className="text-muted-foreground">{t("core.money.method")}</dt>
        <dd>{t(`core.method.${d.method}`)}</dd>
        {layout.show_reference && d.reference ? (
          <>
            <dt className="text-muted-foreground">{t("core.money.reference")}</dt>
            <dd>
              <bdi dir="auto">{d.reference}</bdi>
            </dd>
          </>
        ) : null}
        <dt className="border-t pt-2 font-semibold">{t("core.money.amount")}</dt>
        <dd className="border-t pt-2 font-bold">
          <bdi dir="ltr">{money.full(d.amount)}</bdi>
        </dd>
        {d.rate && d.base_minor && rateLine ? (
          <>
            <dt className="text-muted-foreground">{t("core.fx.rate_label")}</dt>
            <dd data-testid="print-fx">
              <bdi dir="ltr">
                {d.rate}
                {d.rate_source ? ` (${t(`core.fx.source_${d.rate_source}` as never)})` : ""}{" "}
                {t("core.fx.equals", {
                  amount: money.full({
                    unit: baseUnit(),
                    minor: d.base_minor,
                  } as typeof d.amount),
                })}
              </bdi>
            </dd>
          </>
        ) : null}
        {partyBalance ? (
          <>
            <dt className="text-muted-foreground">{t("core.print.party_balance")}</dt>
            <dd>
              <bdi dir="ltr">{money.full(partyBalance)}</bdi>
            </dd>
          </>
        ) : null}
      </dl>
    </Page>
  );
}

/**
 * Print preview in a side sheet: paper, copies and the account balance, starting
 * from the company's print settings. The pages are also placed straight under
 * `body`, where only they are printed.
 */
function PreviewSheet({
  open,
  onOpenChange,
  hasBalance,
  page,
  testId,
  name,
}: {
  /** What "Save as PDF" calls the file. */
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hasBalance: boolean;
  page: (layout: PrintSettings, company: Company | undefined, className: string) => ReactNode;
  testId: string;
}) {
  const t = useT();
  const locale = useLocale();
  const settings = useCoreQuery("core.settings.get", {}).data;
  const paperId = useId();
  const copiesId = useId();
  // What the user changes here lasts for this preview; Settings holds the default.
  const [picked, setPicked] = useState<Partial<PrintSettings>>({});
  const layout: PrintSettings = {
    ...DEFAULT_PRINT,
    ...settings?.print,
    ...picked,
  };
  const change = (patch: Partial<PrintSettings>) => setPicked((p) => ({ ...p, ...patch }));
  const company = settings?.company;
  const doPrint = usePrintLocked(layout.lock);
  const shop = useShop();
  const gate = usePrintGate(layout.lock);
  const rule = useShopPageRule();
  // a PDF holds one copy, whatever the number set for the printer
  const [asPdf, setAsPdf] = useState(false);
  const copies = asPdf ? 1 : layout.copies;
  const savePdf = () =>
    gate(() => {
      flushSync(() => setAsPdf(true));
      window.addEventListener("afterprint", () => setAsPdf(false), { once: true });
      savePaperAsPdf(name);
    });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={dirOf(locale) === "rtl" ? "left" : "right"}
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="gap-3 overflow-y-auto data-[side=left]:w-full data-[side=left]:sm:max-w-2xl data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        data-testid={testId}
      >
        <SheetHeader>
          <SheetTitle>{t("core.print.preview")}</SheetTitle>
          <SheetDescription>{t(shop ? "core.papers.pdf_hint" : "core.print.pdf_hint")}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-wrap items-end gap-4 px-4">
          <label className="flex flex-col gap-1 text-small" htmlFor={paperId}>
            {t("core.print.paper")}
            <NativeSelect
              id={paperId}
              value={layout.paper}
              onChange={(e) =>
                change({
                  paper: PAPERS.find((p) => p === e.target.value) ?? "A4",
                })
              }
            >
              {PAPERS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="flex flex-col gap-1 text-small" htmlFor={copiesId}>
            {t("core.print.copies")}
            <NativeSelect
              id={copiesId}
              value={String(layout.copies)}
              onChange={(e) => change({ copies: Number(e.target.value) })}
            >
              {COPIES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </NativeSelect>
          </label>
          {hasBalance ? (
            <label className="flex items-center gap-2 text-small">
              <Checkbox checked={layout.show_balance} onCheckedChange={(on) => change({ show_balance: on === true })} />
              {t("core.print.show_balance")}
            </label>
          ) : null}
          {shop ? (
            <Button variant="outline" className="ms-auto" onClick={savePdf} data-testid="paper-pdf">
              <FileDown aria-hidden />
              {t("core.papers.save_pdf")}
            </Button>
          ) : null}
          <Button className={shop ? undefined : "ms-auto"} onClick={doPrint}>
            <Printer aria-hidden />
            {t("core.invoice.print")}
          </Button>
        </div>
        <div className="bg-muted/40 p-4">
          {shop ? (
            <PaperFrame paper={layout.paper}>{page(layout, company, cn())}</PaperFrame>
          ) : (
            page(layout, company, cn())
          )}
        </div>
      </SheetContent>
      {open ? (
        <PrintPortal>
          <style>{rule(layout, copies)}</style>
          {COPIES.slice(0, copies).map((n) => (
            <Fragment key={n}>{page(layout, company, cn(n < copies && PAGE_BREAK))}</Fragment>
          ))}
        </PrintPortal>
      ) : null}
    </Sheet>
  );
}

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
  return (
    <PreviewSheet
      open={open}
      onOpenChange={onOpenChange}
      hasBalance={!!partyBalance}
      name={`invoice-${invoice.number}`}
      testId="invoice-print-sheet"
      page={(layout, company, className) => (
        <InvoiceDocument
          invoice={invoice}
          company={company}
          layout={layout}
          partyBalance={layout.show_balance ? partyBalance : null}
          className={className}
        />
      )}
    />
  );
}

export function ReceiptSheet({ doc, onClose }: { doc: PaymentDoc; onClose: () => void }) {
  const parties = useCoreQuery("core.party.list", { kind: "all" }, !!doc.party_id);
  const balance = parties.data?.find((p) => p.id === doc.party_id)?.balance ?? null;
  return (
    <PreviewSheet
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      hasBalance={!!balance}
      name={`receipt-${doc.number}`}
      testId="receipt-print-sheet"
      page={(layout, company, className) => (
        <ReceiptDocument
          doc={doc}
          company={company}
          layout={layout}
          partyBalance={layout.show_balance ? balance : null}
          className={className}
        />
      )}
    />
  );
}

/** Bare print preview of an invoice; the toolbar hides when printing. */
export function PrintScreen() {
  const t = useT();
  const errorText = useErrorText();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const inv = useCoreQuery("core.invoice.get", { id }, !!id);
  const settings = useCoreQuery("core.settings.get", {});
  const d = inv.data;
  const c = settings.data?.company;
  const layout = settings.data?.print ?? DEFAULT_PRINT;
  const doPrint = usePrintLocked(layout.lock);
  const shop = useShop();
  const gate = usePrintGate(layout.lock);
  const rule = useShopPageRule();
  // a paper printed before the settings arrive would miss the seller
  const ready = !!d && !settings.isPending;
  const back = d ? `${d.kind.startsWith("sale") ? "/sales" : "/purchases"}/${d.id}` : "/sales";

  return (
    <div className="min-h-dvh bg-muted/40 print:bg-background" data-testid="print-view">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b bg-background/95 px-4 py-2 print:hidden">
        <Button variant="ghost" render={<Link to={back} />}>
          <DirectionalIcon icon={ArrowLeft} mirror className="size-4" />
          {t("core.print.back")}
        </Button>
        <div className="flex gap-2">
          {shop ? (
            <Button
              variant="outline"
              disabled={!ready}
              onClick={() => gate(() => savePaperAsPdf(`invoice-${d?.number}`))}
              data-testid="paper-pdf"
            >
              <FileDown aria-hidden />
              {t("core.papers.save_pdf")}
            </Button>
          ) : null}
          <Button onClick={doPrint} disabled={!ready}>
            <Printer aria-hidden />
            {t("core.invoice.print")}
          </Button>
        </div>
      </div>
      <QueryState
        pending={inv.isPending}
        error={inv.error ? errorText(inv.error) : null}
        onRetry={() => inv.refetch()}
        rows={10}
      >
        {d ? (
          <>
            <style>{rule(layout, 1)}</style>
            {shop ? (
              <div className="px-2">
                <PaperFrame paper={layout.paper}>
                  <InvoiceDocument invoice={d} company={c} layout={layout} className="my-6" />
                </PaperFrame>
              </div>
            ) : (
              <InvoiceDocument invoice={d} company={c} layout={layout} className="my-6" />
            )}
          </>
        ) : null}
      </QueryState>
    </div>
  );
}
