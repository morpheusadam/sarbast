import { type Invoice, intStr, isOverLimit, isoDate, type Money } from "@sarbast/client-core";
import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { PortalLinkButton } from "../screens/portal-link";
import { Facts, Panel, Screen } from "../ui";
import {
  balanceOf,
  baseOf,
  type InvoiceState,
  isOpen,
  stateKey,
  StateChip,
  stateOf,
  useNamedParties,
  usePayAccounts,
} from "./invoice-common";
import { OverLimit } from "./invoice-form";
import {
  noAnswers,
  SettleDialog,
  type SettleBill,
  type SettleFor,
  useSettle,
  useSettleProblem,
} from "./invoice-settle";
import { CompanyLine, DeleteAction, LinkButton, ListTable, Missing } from "./kit";
import { useCurrencyName } from "./money-common";

/** One invoice: what it says, what was paid of it, and everything that can be done with it. */
export function ClassicInvoice() {
  const { id = "" } = useParams({ strict: false }) as { id?: string };
  const inv = useCoreQuery("core.invoice.get", { id });
  return inv.data ? <View d={inv.data} /> : <Missing query={inv} back="/sales" />;
}

function View({ d }: { d: Invoice }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const currency = useCurrencyName();
  const { list: parties, walkIn } = useNamedParties();
  const remove = useCoreMutation("core.invoice.void");
  const [paying, setPaying] = useState<SettleFor | null>(null);
  const state = stateOf(d, todayIso());
  const { total, paid, left } = balanceOf(d);
  const party = parties.find((p) => p.id === d.party_id);
  const sale = d.kind.startsWith("sale");
  const back = d.kind.endsWith("_return");
  const cancelled = state === "cancelled";
  // a customer without a name has no account the money could stay on
  const moneyGoes = d.party_id === walkIn && d.payments.length > 0;
  const subtotal = d.doc_subtotal ?? d.subtotal;
  const discount = d.doc_discount ?? d.discount;
  const tax = d.doc_tax ?? d.tax;
  const sumRow = (label: string, amount: Money, sign = "") => (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">
        {sign}
        {money.full(amount)}
      </dd>
    </div>
  );

  return (
    <Screen
      title={t("core.classic.invoice.view_title", { number: d.number })}
      description={<CompanyLine />}
      actions={
        <>
          {back || cancelled || (state !== "draft" && !isOpen(state)) ? null : (
            <Button onClick={() => setPaying(state === "draft" ? "draft" : "open")} data-testid="invoice-pay">
              {t(state === "draft" ? "core.classic.invoice.finish" : "core.classic.invoice.pay.add")}
            </Button>
          )}
          {sale && party && d.status === "posted" ? <PortalLinkButton partyId={party.id} /> : null}
          <LinkButton to={`/print/${d.id}`}>{t("core.classic.invoice.print")}</LinkButton>
          <Button
            variant="outline"
            render={<Link to="/print/$id" params={{ id: d.id }} search={{ pdf: 1 } as never} />}
          >
            {t("core.classic.invoice.download")}
          </Button>
          {back || cancelled ? null : (
            <>
              <LinkButton to={`${baseOf(d.kind)}/${d.id}/edit`} testId="invoice-edit">
                {t("core.classic.edit")}
              </LinkButton>
              <DeleteAction
                name={t("core.classic.invoice.view_title", { number: d.number })}
                label={t("core.classic.invoice.remove")}
                question={t(moneyGoes ? "core.classic.invoice.remove_ask_money" : "core.classic.invoice.remove_ask")}
                done={t("core.classic.invoice.removed")}
                run={async () => {
                  await remove.mutateAsync({
                    id: d.id,
                    reason: t("core.classic.money.void_reason"),
                    ...(moneyGoes ? { with_payments: true } : { keep_payments: true }),
                  });
                  void navigate({ to: "/sales" });
                }}
                outlined
              />
            </>
          )}
          <LinkButton to="/sales">{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-invoice"
    >
      {state === "draft" ? (
        <p role="status" className="rounded-lg border bg-muted/60 p-3 text-small">
          {t("core.classic.invoice.draft_note")}
        </p>
      ) : null}
      <Panel title={t("core.classic.invoice.info")} actions={<StateChip state={state} />}>
        <Facts
          items={[
            { label: t("core.classic.invoice.number"), value: <bdi>{d.number}</bdi> },
            {
              label: t("core.classic.kind"),
              value: t(sale ? "core.classic.invoice.sale" : "core.classic.invoice.purchase"),
            },
            { label: t("core.classic.currency"), value: currency(total.unit) },
            ...(party ? [{ label: t("core.classic.customer"), value: party.name }] : []),
            { label: t("core.classic.invoice.issue_date"), value: fmt.date(d.date) },
            { label: t("core.classic.invoice.due_date"), value: fmt.date(d.due_date) },
          ]}
        />
      </Panel>
      <Panel title={t("core.classic.invoice.rows")}>
        <Lines d={d} />
      </Panel>
      {d.notes ? (
        <Panel title={t("core.classic.note")}>
          <p className="whitespace-pre-line">{d.notes}</p>
        </Panel>
      ) : null}
      {d.payments.length ? (
        <Panel title={t("core.classic.invoice.payments")}>
          <ul className="flex flex-col divide-y">
            {d.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex flex-col gap-0.5">
                  <span>
                    <strong className="tabular-nums">{money.full(p.amount)}</strong>
                    {" · "}
                    {t(`core.classic.invoice.method.${p.method}` as MessageKey)}{" "}
                    {p.reference ? <bdi>{p.reference}</bdi> : null}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {[fmt.date(p.date), p.account_name].filter(Boolean).join(" · ")}
                  </span>
                </div>
                <Link to={`/money/${p.id}` as never} className="text-primary underline">
                  {p.number}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {d.status !== "draft" && d.moves?.length ? (
        <Panel title={t("core.classic.invoice.moves")}>
          <ListTable
            rows={d.moves}
            rowKey={(m) => m.id}
            columns={[
              {
                key: "number",
                label: t("core.classic.goods.move_number"),
                cell: (m) => (
                  <Link to={`/movements/${m.id}` as never} className="text-primary underline">
                    <bdi dir="ltr">{m.number}</bdi>
                  </Link>
                ),
              },
              {
                key: "kind",
                label: t("core.classic.kind"),
                cell: (m) => t(m.direction === "in" ? "core.classic.invoice.move_in" : "core.classic.invoice.move_out"),
              },
              { key: "item", label: t("core.classic.product"), cell: (m) => m.item_name },
              { key: "qty", label: t("core.classic.quantity"), cell: (m) => fmt.number(m.qty), end: true },
            ]}
            empty={{ title: "" }}
          />
        </Panel>
      ) : null}
      <Panel title={t("core.classic.invoice.summary")}>
        <dl className="flex max-w-md flex-col gap-2" data-testid="invoice-summary">
          {sumRow(t("core.classic.invoice.subtotal"), subtotal)}
          {BigInt(discount.minor) > 0n ? sumRow(t("core.classic.invoice.discount"), discount, "−") : null}
          {BigInt(tax.minor) > 0n ? sumRow(t("core.classic.invoice.tax_sum"), tax, "+") : null}
          {sumRow(t("core.classic.invoice.total"), total)}
          {sumRow(t("core.classic.invoice.state.paid"), paid)}
          {sumRow(t("core.classic.invoice.remaining"), left)}
        </dl>
      </Panel>
      {paying ? <PayDialog d={d} mode={paying} named={!!party} onClose={() => setPaying(null)} /> : null}
    </Screen>
  );
}

function Lines({ d }: { d: Invoice }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const cell = (m: Money | null | undefined): ReactNode => (m ? money.full(m) : "-");
  return (
    <ListTable
      rows={d.lines.map((l, n) => ({ ...l, n }))}
      rowKey={(l) => String(l.n)}
      testId="invoice-lines"
      columns={[
        {
          key: "item",
          label: t("core.classic.product"),
          cell: (l) =>
            l.item_id ? (
              <Link to={`/items/${l.item_id}` as never} className="text-primary underline">
                <bdi>{l.item_code || l.item_name}</bdi>
              </Link>
            ) : (
              "-"
            ),
        },
        {
          key: "text",
          label: t("core.classic.invoice.text"),
          cell: (l) => l.input?.description || l.description || l.item_name,
        },
        { key: "warehouse", label: t("core.classic.warehouse_one"), cell: (l) => l.warehouse_name || "-" },
        { key: "qty", label: t("core.classic.invoice.qty"), cell: (l) => fmt.number(l.qty), end: true },
        {
          key: "price",
          label: t("core.classic.invoice.price"),
          cell: (l) => cell(l.doc_unit_price ?? l.unit_price),
          end: true,
        },
        {
          key: "tax",
          label: t("core.classic.invoice.tax_pct"),
          cell: (l) => fmt.number(l.tax_rate ?? "0"),
          end: true,
        },
        {
          key: "discount",
          label: t("core.classic.invoice.discount"),
          cell: (l) => cell(l.doc_discount ?? l.discount),
          end: true,
        },
        {
          key: "total",
          label: t("core.classic.invoice.line_total"),
          cell: (l) => cell(l.doc_total ?? l.total),
          end: true,
        },
      ]}
      empty={{ title: t("core.classic.invoice.no_lines") }}
    />
  );
}

/** Finishes a draft, or takes money for an invoice that is still open. */
function PayDialog({ d, mode, named, onClose }: { d: Invoice; mode: SettleFor; named: boolean; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = usePayAccounts().list;
  const convert = useCoreMutation("core.invoice.convert");
  const receive = useCoreMutation("core.money.save");
  const [answers, setAnswers] = useState(() => noAnswers(workingDate(), d.due_date));
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [overLimit, setOverLimit] = useState<{ message: string; confirm: () => void } | null>(null);
  const { left } = balanceOf(d);
  const bill: SettleBill = {
    kind: d.kind.startsWith("sale") ? "sale" : "purchase",
    named,
    due: BigInt(left.minor),
    unit: left.unit,
    date: d.date,
    accounts,
  };
  const sum = useSettle(bill, answers, true);
  const problemOf = useSettleProblem();
  const pending = convert.isPending || receive.isPending;

  const submit = (overOk = false) => {
    setAsked(true);
    if (problemOf(bill, answers, sum) || pending) return;
    const owes = answers.choice === "debt" || sum.left > 0n;
    const state: InvoiceState = !owes
      ? "paid"
      : answers.choice === "part" || balanceOf(d).paid.minor !== "0"
        ? "partial"
        : d.due_date < todayIso()
          ? "overdue"
          : "sent";
    const done = {
      onSuccess: () => {
        toast.add({ title: t("core.classic.invoice.pay.saved", { state: t(stateKey(state)) }), type: "success" });
        onClose();
      },
      onError: (e: unknown) => {
        if (isOverLimit(e)) setOverLimit({ message: errorText(e), confirm: () => submit(true) });
        else setFailed(errorText(e));
      },
    };
    const payments = answers.choice === "debt" ? [] : sum.payments();
    if (mode === "draft") {
      convert.mutate(
        {
          id: d.id,
          date: d.date,
          due_date: d.due_date,
          ...(payments.length ? { payments } : {}),
          ...(overOk ? { over_limit_ok: true } : {}),
        },
        done,
      );
      return;
    }
    const [money] = payments;
    if (!money) return;
    receive.mutate(
      {
        ...money,
        kind: bill.kind === "sale" ? "receipt" : "payment",
        ...(named ? { party_id: d.party_id } : {}),
        reference: money.reference ?? "",
        date: isoDate(answers.date),
        amount_minor: intStr(money.amount_minor),
        invoice_id: d.id,
      },
      done,
    );
  };

  return (
    <>
      <SettleDialog
        mode={mode}
        bill={bill}
        answers={answers}
        onChange={(a) => {
          setAnswers(a);
          setAsked(false);
          setFailed(null);
        }}
        sum={sum}
        error={failed ?? (asked ? problemOf(bill, answers, sum) : null)}
        pending={pending}
        onSave={() => submit()}
        onClose={onClose}
      />
      <OverLimit ask={overLimit} pending={pending} onClose={() => setOverLimit(null)} />
    </>
  );
}
