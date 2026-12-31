import { decAdd, type Invoice, intStr, type Money, parseUserDecimal, type Settings } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { useParams, useSearch } from "@tanstack/react-router";
import { Fragment, useEffect, useRef } from "react";
import { useCoreQuery, useMoney } from "../lib";
import { useCompanyArt } from "../papers/art";
import { PaperFrame } from "../papers/frame";
import { usePrintGate, usePrintLocked } from "../print-lock";
import { savePaperAsPdf } from "../report-print";
import { lineSum } from "../shop-invoice-math";
import { balanceOf, baseOf, useNamedParties } from "./invoice-common";
import { LinkButton, Missing } from "./kit";

const PAGE = "@page { size: A4; margin: 12mm; }";

/** The printed invoice: seller and buyer, the rows, their sums and the total; the bar on top is not printed. */
export function ClassicInvoicePrint() {
  const t = useT();
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const { pdf } = useSearch({ strict: false }) as { pdf?: number };
  const inv = useCoreQuery("core.invoice.get", { id });
  const settings = useCoreQuery("core.settings.get", {});
  const parties = useNamedParties();
  const lock = settings.data?.print.lock;
  const doPrint = usePrintLocked(lock);
  const gate = usePrintGate(lock);
  const d = inv.data;
  const ready = !!d && !settings.isPending && !parties.pending;
  const asked = useRef(false);
  // "download" lands here: the file is made by the browser's own "save as PDF"
  useEffect(() => {
    if (!pdf || !ready || asked.current) return;
    asked.current = true;
    const at = setTimeout(() => gate(() => savePaperAsPdf(`invoice-${d.number}`)), 300);
    return () => {
      clearTimeout(at);
      asked.current = false;
    };
    // the gate is a new function on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, ready, d?.number]);

  if (!d || !ready) return <Missing query={d ? settings : inv} back="/sales" />;
  return (
    <div className="min-h-dvh bg-muted/40 print:bg-background" data-testid="print-view">
      <style>{PAGE}</style>
      <div className="sticky top-0 z-10 flex justify-center gap-2 border-b bg-background/95 p-2 print:hidden">
        <Button onClick={doPrint}>{t("core.classic.invoice.print")}</Button>
        <LinkButton to={`${baseOf(d.kind)}/${d.id}`}>{t("core.classic.back")}</LinkButton>
      </div>
      <div className="px-2 py-6 print:p-0">
        <PaperFrame paper="A4">
          <Paper
            d={d}
            print={settings.data?.print}
            seller={settings.data?.company}
            buyer={parties.list.find((p) => p.id === d.party_id)}
          />
        </PaperFrame>
      </div>
    </div>
  );
}

type Side = { name: string; phone: string; address: string };

function Paper({ d, print, seller, buyer }: { d: Invoice; print?: Settings["print"]; seller?: Side; buyer?: Side }) {
  const t = useT();
  const art = useCompanyArt();
  const logo = print?.show_logo !== false ? art.logo : "";
  const marks = (
    [
      ["signature", print?.show_signatures !== false ? art.signature : ""],
      ["stamp", print?.show_stamp !== false ? art.stamp : ""],
    ] as const
  ).filter(([, src]) => src);
  const facts = (side?: Side) =>
    side && {
      ...side,
      phone: print?.show_phone !== false ? side.phone : "",
      address: print?.show_address !== false ? side.address : "",
    };
  const fmt = useFormat();
  const money = useMoney();
  const { total, paid } = balanceOf(d);
  const full = (minor: bigint) => money.full({ unit: total.unit, minor: intStr(String(minor)) });
  const rows = d.lines.map((l) => {
    const price: Money = l.doc_unit_price ?? l.unit_price;
    return {
      l,
      price: BigInt(price.minor),
      gross: lineSum(parseUserDecimal(l.qty) ?? "0", BigInt(price.minor), 0n).gross,
      discount: BigInt((l.doc_discount ?? l.discount).minor),
      total: BigInt((l.doc_total ?? l.total).minor),
    };
  });
  const sum = (pick: (r: (typeof rows)[number]) => bigint) => rows.reduce((a, r) => a + pick(r), 0n);
  const count = d.lines.reduce((a, l) => decAdd(a, l.qty), "0");
  const head = [
    t("core.classic.invoice.paper.sku"),
    t("core.classic.invoice.paper.goods"),
    t("core.classic.invoice.qty"),
    t("core.classic.invoice.paper.price"),
    t("core.classic.invoice.paper.discount"),
    t("core.classic.invoice.paper.final"),
  ];
  const cell = "border p-2 text-center";
  return (
    <article className="flex flex-col gap-4 bg-card p-6 text-small text-card-foreground shadow-sm print:p-0 print:shadow-none">
      <header className="flex items-center justify-between gap-4">
        {logo ? <img src={logo} alt="" className="max-h-16 max-w-32 object-contain" /> : null}
        <h1 className="text-h2 font-bold">
          {t(d.kind.startsWith("sale") ? "core.classic.invoice.paper.sale" : "core.classic.invoice.paper.purchase")}
        </h1>
        <div className="flex flex-col gap-1">
          <p>{t("core.classic.invoice.paper.date", { date: fmt.date(d.date) })}</p>
          <p>{t("core.classic.invoice.paper.order", { number: d.number })}</p>
        </div>
      </header>
      <div className="grid grid-cols-2 gap-4">
        <SideBox
          title={t("core.classic.invoice.paper.seller")}
          name={t("core.classic.invoice.paper.name_of_shop")}
          side={facts(seller)}
        />
        <SideBox title={t("core.classic.invoice.paper.buyer")} name={t("core.classic.name")} side={facts(buyer)} />
      </div>
      <table className="w-full border-collapse" data-testid="paper-rows">
        <thead>
          <tr className="bg-muted">
            {head.map((h) => (
              <th key={h} className={cell}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ l, price, discount, total: final }, n) => (
            <tr key={n} className="break-inside-avoid">
              <td className={cell}>
                <bdi>{l.item_code || "-"}</bdi>
              </td>
              <td className="border p-2">{l.input?.description || l.description || l.item_name}</td>
              <td className={cell}>{fmt.number(l.qty)}</td>
              <td className={cell}>{full(price)}</td>
              <td className={cell}>{full(discount)}</td>
              <td className={cell}>{full(final)}</td>
            </tr>
          ))}
          <tr className="bg-muted font-semibold">
            <td className={cell} colSpan={2}>
              {t("core.classic.invoice.paper.sum")}
            </td>
            <td className={cell}>{fmt.number(count)}</td>
            <td className={cell}>{full(sum((r) => r.gross))}</td>
            <td className={cell}>{full(sum((r) => r.discount))}</td>
            <td className={cell}>{full(sum((r) => r.total))}</td>
          </tr>
        </tbody>
      </table>
      <div className="grid grid-cols-3 border text-center">
        <p className="border-e p-3">{t("core.classic.invoice.paper.shipping", { amount: fmt.number("0") })}</p>
        <p className="border-e p-3">{t("core.classic.invoice.paper.paid", { amount: money.full(paid) })}</p>
        <p className="p-3 text-body font-bold">{money.full(total)}</p>
      </div>
      {marks.length ? (
        <div className="flex break-inside-avoid justify-end gap-8" data-testid="paper-marks">
          {marks.map(([kind, src]) => (
            <img key={kind} src={src} alt={t(`core.papers.${kind}`)} className="h-20 max-w-40 object-contain" />
          ))}
        </div>
      ) : null}
      {print?.footer_note ? <p className="whitespace-pre-line">{print.footer_note}</p> : null}
      <p className="text-caption text-muted-foreground">{t("core.classic.invoice.paper.note")}</p>
    </article>
  );
}

function SideBox({ title, name, side }: { title: string; name: string; side?: Side }) {
  const t = useT();
  const facts = [
    [name, side?.name],
    [t("core.classic.invoice.paper.phone"), side?.phone],
    [t("core.classic.invoice.paper.address"), side?.address],
  ].filter(([, value]) => value);
  const shown = facts.length ? facts : [[name, "-"]];
  return (
    <section className="rounded-lg border">
      <h2 className="border-b bg-muted p-2 text-center font-semibold">{title}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 p-3">
        {shown.map(([label, value]) => (
          <Fragment key={label}>
            <dt className="text-muted-foreground">
              {label}
              {":"}
            </dt>
            <dd>
              <bdi>{value}</bdi>
            </dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}
