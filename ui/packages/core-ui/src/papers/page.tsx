import type { Company, PrintSettings } from "@sarbast/client-core";
import { toDigits, useDigitSet, useLocale, useT } from "@sarbast/i18n";
import { cn } from "@sarbast/ui-kit";
import type { CSSProperties, ReactNode } from "react";
import { useCompanyArt } from "./art";

/** Raw text (a number of a document, a phone) in the digits the app is set to. */
export function useDigits(): (text: string) => string {
  const locale = useLocale();
  const digits = useDigitSet();
  return (text) => toDigits(text, locale, digits);
}

/** The shop's printed page: letterhead with its logo and colour, body, signatures, stamp, footer. */
export function ShopPage({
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
  const art = useCompanyArt();
  const digits = useDigits();
  const roll = layout.paper === "80mm";
  const logo = layout.show_logo !== false ? art.logo : "";
  const signature = layout.show_signatures ? art.signature : "";
  const stamp = layout.show_stamp !== false ? art.stamp : "";
  const contacts = [
    layout.show_phone !== false && company?.phone ? digits(company.phone) : "",
    company?.email ?? "",
    company?.website ?? "",
  ].filter(Boolean);
  const ids = [
    company?.registration_number
      ? `${t("core.papers.registration_number")}: ${digits(company.registration_number)}`
      : "",
    layout.show_tax_id && company?.tax_id ? `${t("core.contact.tax_id")}: ${digits(company.tax_id)}` : "",
  ].filter(Boolean);
  return (
    <article
      data-paper={layout.paper}
      style={company?.brand_color ? ({ "--paper-accent": company.brand_color } as CSSProperties) : undefined}
      className={cn(
        "mx-auto flex w-full flex-col bg-card text-card-foreground shadow-sm print:my-0 print:max-w-none print:p-0 print:shadow-none",
        roll ? "max-w-[20rem] gap-3 p-3 text-caption" : "max-w-[52rem] gap-5 p-8",
        layout.paper === "A5" && "gap-4 p-5",
        className,
      )}
    >
      <header
        className={cn(
          "flex gap-4 border-b-2 border-[var(--paper-accent,var(--border))] [print-color-adjust:exact]",
          roll ? "flex-col items-center gap-2 pb-2 text-center" : "items-start justify-between pb-4",
        )}
      >
        <div className={cn("flex min-w-0 gap-3", roll ? "flex-col items-center gap-1" : "items-start")}>
          {logo ? (
            <img
              src={logo}
              alt=""
              data-testid="paper-logo"
              className={cn(
                "shrink-0 rounded bg-white object-contain",
                roll ? "max-h-16 max-w-40" : "max-h-20 max-w-32",
              )}
            />
          ) : null}
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className={cn("font-bold text-[var(--paper-accent,inherit)]", roll ? "text-body" : "text-h2")}>
              {company?.name}
            </h1>
            {company?.legal_name ? <p className="text-small text-muted-foreground">{company.legal_name}</p> : null}
            {layout.show_address !== false && company?.address ? (
              <p className="text-small">
                {company.address}
                {company.city ? ` · ${company.city}` : ""}
              </p>
            ) : null}
            {contacts.length > 0 ? (
              <p className={cn("flex flex-wrap gap-x-3 text-small", roll && "justify-center")}>
                {contacts.map((c) => (
                  <bdi key={c} dir="ltr" className="break-all">
                    {c}
                  </bdi>
                ))}
              </p>
            ) : null}
            {ids.map((line) => (
              <p key={line} className="text-caption text-muted-foreground">
                {line}
              </p>
            ))}
            {layout.header_note ? <p className="text-small whitespace-pre-line">{layout.header_note}</p> : null}
          </div>
        </div>
        <div className={cn("flex shrink-0 flex-col gap-0.5", roll ? "items-center" : "items-end text-end")}>
          {heading}
        </div>
      </header>
      {children}
      {layout.show_signatures || stamp ? (
        <footer className="mt-auto grid break-inside-avoid grid-cols-2 items-end gap-8 pt-6 text-caption text-muted-foreground">
          {[0, 1].map((side) => (
            <div key={side} className="flex flex-col gap-1">
              <div className="flex min-h-16 items-end justify-center gap-2">
                {side === 0 && signature ? (
                  <img
                    src={signature}
                    alt=""
                    data-testid="paper-signature"
                    className="max-h-16 max-w-28 rounded bg-white object-contain"
                  />
                ) : null}
                {side === 0 && stamp ? (
                  <img
                    src={stamp}
                    alt=""
                    data-testid="paper-stamp"
                    className="max-h-24 max-w-24 rounded bg-white object-contain"
                  />
                ) : null}
              </div>
              {layout.show_signatures ? <p className="border-t pt-2">{signatures[side]}</p> : null}
            </div>
          ))}
        </footer>
      ) : null}
      {layout.footer_note ? (
        <p className="text-center text-caption break-words whitespace-pre-line text-muted-foreground">
          {layout.footer_note}
        </p>
      ) : null}
    </article>
  );
}
