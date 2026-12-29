import {
  type Company,
  decIsZero,
  decSub,
  type IntStr,
  intStr,
  type Invoice,
  type Item,
  type Money,
  type Party,
  type PrintSettings,
} from "@sarbast/client-core";
import { useFormat, useLocale, useT } from "@sarbast/i18n";
import { cn } from "@sarbast/ui-kit";
import { Fragment } from "react";
import { useCoreQuery, useMoney } from "../lib";
import { useUnitName } from "../shop";
import { invoiceBalances } from "./balance";
import { ShopPage, useDigits } from "./page";
import { amountInWords } from "./words";

type Buyer = Pick<Party, "name" | "phone" | "address" | "city" | "balance">;

/** One invoice on the shop's paper. The buyer and the items come from the caller. */
export function ShopInvoiceView({
  invoice: d,
  company,
  buyer,
  items,
  layout,
  className,
}: {
  invoice: Invoice;
  company?: Company;
  buyer?: Buyer;
  items: ReadonlyMap<string, Pick<Item, "code" | "unit" | "unit_label">>;
  layout: PrintSettings;
  className?: string;
}) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const money = useMoney();
  const digits = useDigits();
  const unitName = useUnitName();
  const roll = layout.paper === "80mm";
  const code = !roll && layout.show_item_code !== false && d.lines.some((l) => items.get(l.item_id)?.code);
  const discounts = !roll && layout.show_discount !== false && d.lines.some((l) => !decIsZero(l.discount.minor));
  const taxes = !roll && layout.show_tax !== false && d.lines.some((l) => l.tax && !decIsZero(l.tax.minor));
  const balances = layout.show_balance && buyer ? invoiceBalances(d, buyer.balance.minor) : null;
  const signed = (minor: IntStr) => {
    const owed = BigInt(minor) > 0n;
    const amount = money.full({ unit: d.total.unit, minor: intStr(owed ? minor : decSub("0", minor)) });
    if (BigInt(minor) === 0n) return amount;
    return `${amount} (${t(owed ? "core.papers.owes" : "core.papers.is_owed")})`;
  };
  const row = (label: string, value: Money | string, strong = false) => (
    <Fragment key={label}>
      <dt className={cn(strong ? "border-t pt-1 font-semibold" : "text-muted-foreground")}>{label}</dt>
      <dd className={cn("text-end", strong && "border-t pt-1 font-bold")}>
        <bdi>{typeof value === "string" ? value : money.amount(value)}</bdi>
      </dd>
    </Fragment>
  );
  const heading = (
    <>
      <p className="text-h3 font-semibold text-[var(--paper-accent,inherit)]">
        {t(
          d.kind === "sale_return"
            ? "core.print.sale_return_title"
            : d.kind === "purchase_return"
              ? "core.print.purchase_return_title"
              : d.kind === "purchase"
                ? "core.print.purchase_title"
                : d.status === "draft"
                  ? "core.print.proforma_title"
                  : "core.print.sale_title",
        )}
      </p>
      <p className="font-medium">
        <bdi dir="ltr">{digits(d.number)}</bdi>
      </p>
      <p className="text-small">
        {t("core.invoice.date")}: {fmt.date(d.date)}
      </p>
      {d.due_date && d.due_date !== d.date ? (
        <p className="text-small">
          {t("core.invoice.due_date")}: {fmt.date(d.due_date)}
        </p>
      ) : null}
      {d.status !== "posted" ? (
        <p className="text-small font-semibold text-warning">{t(`core.status.${d.status}`)}</p>
      ) : null}
    </>
  );
  const cell = "py-1.5 px-1 first:ps-0 last:pe-0 align-top";
  const number = cn(cell, "text-end whitespace-nowrap");
  return (
    <ShopPage
      layout={layout}
      company={company}
      heading={heading}
      signatures={[t("core.print.signature_seller"), t("core.print.signature_buyer")]}
      className={className}
    >
      <section className="flex flex-col" data-testid="paper-buyer">
        <p className="text-caption text-muted-foreground">
          {t(d.kind.startsWith("sale") ? "core.print.bill_to" : "core.print.bill_from")}
        </p>
        <p className="text-body font-semibold">{d.party_name}</p>
        {layout.show_buyer_contact !== false && buyer ? (
          <p className="text-small">
            {buyer.phone ? (
              <span className="me-3">
                <bdi dir="ltr">{digits(buyer.phone)}</bdi>
              </span>
            ) : null}
            {[buyer.address, buyer.city].filter(Boolean).join(" · ")}
          </p>
        ) : null}
      </section>
      <table className={cn("w-full border-collapse", roll ? "text-caption" : "text-small")}>
        <thead>
          <tr className="border-b border-[var(--paper-accent,var(--border))] text-muted-foreground">
            {roll ? null : <th className={cn(cell, "w-6 text-start font-medium")}>#</th>}
            {code ? <th className={cn(cell, "text-start font-medium")}>{t("core.papers.item_code")}</th> : null}
            <th className={cn(cell, "text-start font-medium")}>{t("core.invoice.item")}</th>
            <th className={cn(number, "font-medium")}>{t("core.invoice.qty")}</th>
            {roll ? null : <th className={cn(number, "font-medium")}>{t("core.invoice.unit_price")}</th>}
            {discounts ? <th className={cn(number, "font-medium")}>{t("core.invoice.discount")}</th> : null}
            {taxes ? <th className={cn(number, "font-medium")}>{t("core.invoice.tax")}</th> : null}
            <th className={cn(number, "font-medium")}>{t("core.invoice.line_total")}</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => {
            const item = items.get(l.item_id);
            const unit = layout.show_unit !== false ? unitName({ unit: l.unit, unit_label: item?.unit_label }) : "";
            return (
              <tr key={`${l.item_id}-${i}`} className="break-inside-avoid border-b">
                {roll ? null : <td className={cell}>{fmt.number(String(i + 1))}</td>}
                {code ? (
                  <td className={cell}>
                    <bdi dir="ltr">{digits(item?.code ?? "")}</bdi>
                  </td>
                ) : null}
                <td className={cn(cell, "break-words")}>
                  {l.item_name || l.description}
                  {roll ? (
                    <span className="block text-muted-foreground">
                      <bdi>{money.amount(l.unit_price)}</bdi>
                      {layout.show_discount === false || decIsZero(l.discount.minor) ? null : (
                        <>
                          {` · ${t("core.invoice.discount")} `}
                          <bdi>{money.amount(l.discount)}</bdi>
                        </>
                      )}
                    </span>
                  ) : null}
                </td>
                <td className={number}>
                  <bdi>{fmt.number(l.qty)}</bdi> {unit}
                </td>
                {roll ? null : (
                  <td className={number}>
                    <bdi>{money.amount(l.unit_price)}</bdi>
                  </td>
                )}
                {discounts ? (
                  <td className={number}>
                    {decIsZero(l.discount.minor) ? null : <bdi>{money.amount(l.discount)}</bdi>}
                  </td>
                ) : null}
                {taxes ? (
                  <td className={number}>
                    {!l.tax || decIsZero(l.tax.minor) ? null : <bdi>{money.amount(l.tax)}</bdi>}
                  </td>
                ) : null}
                <td className={cn(number, "font-medium")}>
                  <bdi>{money.amount(l.total)}</bdi>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className={cn("flex break-inside-avoid gap-4", roll ? "flex-col" : "items-start justify-between")}>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {layout.show_words !== false ? (
            <p className="text-small" data-testid="paper-words">
              <span className="text-muted-foreground">{t("core.papers.in_words")}: </span>
              {amountInWords(d.total, locale, t, fmt.number)}
            </p>
          ) : null}
          {layout.show_payments !== false && d.payments.length > 0 ? (
            <div className="text-caption" data-testid="paper-payments">
              <p className="font-semibold">{t("core.papers.payments")}</p>
              {d.payments.map((p) => (
                <p key={p.id} className="flex flex-wrap gap-x-2">
                  <span>{fmt.date(p.date)}</span>
                  <span>{t(`core.method.${p.method}`)}</span>
                  <bdi>{money.amount(p.amount)}</bdi>
                </p>
              ))}
            </div>
          ) : null}
          {layout.show_notes && d.notes ? (
            <p className="rounded-lg border p-2 text-small break-words whitespace-pre-line">{d.notes}</p>
          ) : null}
          {d.receiver_name ? (
            <p className="text-small">
              {t("core.invoice.receiver_name")}: {d.receiver_name}
            </p>
          ) : null}
        </div>
        <dl
          className={cn(
            "grid w-full grid-cols-[1fr_auto] gap-y-1 [&>dt]:pe-4",
            roll ? "text-caption" : "max-w-72 text-small",
          )}
        >
          {row(t("core.invoice.subtotal"), d.subtotal)}
          {layout.show_discount === false || decIsZero(d.discount.minor)
            ? null
            : row(t("core.invoice.discount"), d.discount)}
          {layout.show_tax === false || decIsZero(d.tax.minor) ? null : row(t("core.invoice.tax"), d.tax)}
          {row(t("core.invoice.total"), money.full(d.total), true)}
          {d.doc_total && d.doc_total.unit !== d.total.unit
            ? row(t("core.papers.total_in", { unit: d.doc_total.unit }), money.full(d.doc_total))
            : null}
          {row(t("core.invoice.paid"), d.paid)}
          {row(t("core.invoice.balance"), { unit: d.total.unit, minor: intStr(decSub(d.total.minor, d.paid.minor)) })}
          {balances ? row(t("core.papers.previous_balance"), signed(balances.previous), true) : null}
          {balances ? row(t("core.papers.new_balance"), signed(balances.next)) : null}
        </dl>
      </div>
    </ShopPage>
  );
}

/** The shop's invoice with the buyer and the item codes looked up. */
export function ShopInvoice(props: { invoice: Invoice; company?: Company; layout: PrintSettings; className?: string }) {
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const items = useCoreQuery("core.item.list", {});
  return (
    <ShopInvoiceView
      {...props}
      buyer={parties.data?.find((p) => p.id === props.invoice.party_id)}
      items={new Map(items.data?.map((i) => [i.id, i]))}
    />
  );
}
