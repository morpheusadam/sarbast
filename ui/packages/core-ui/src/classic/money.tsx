import type { Cheque, ChequeStatus, PortalClaim, ShopPaymentDoc } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, NativeSelect, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Link, Navigate, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, workingDate } from "../lib";
import { useSeesCost } from "../screens/staff";
import { Facts, FormDialog, Panel, Screen } from "../ui";
import { useYearRange } from "../years";
import {
  type Column,
  CompanyLine,
  DeleteAction,
  LinkButton,
  ListTable,
  Missing,
  PAGE_SIZE,
  RowAction,
  useKept,
} from "./kit";
import { useAllRows, useWritable } from "./money-common";

const WAITING: readonly ChequeStatus[] = ["on_hand", "deposited", "issued"];
const BOUNCED: readonly ChequeStatus[] = ["bounced", "returned"];

const invoicePath = (p: ShopPaymentDoc) =>
  `${p.invoice_kind?.startsWith("purchase") ? "/purchases" : "/sales"}/${p.invoice_id}`;

/** Each cheque payment with its cheque, so its state can be shown and moved. */
function useCheques() {
  const list = useCoreQuery("core.cheque.list", {}).data;
  return (p: ShopPaymentDoc) =>
    p.method !== "cheque"
      ? undefined
      : list?.find((c) =>
          c.payment_id
            ? c.payment_id === p.id
            : c.number === p.reference && c.amount.minor === p.amount.minor && c.party_name === p.party_name,
        );
}

/** Receipts and payments of the shop: no transfers, nothing deleted; a bounced cheque stays in its tab. */
function usePayments(checks: boolean) {
  const range = useYearRange();
  const all = useAllRows("core.money.page", !checks && range ? range : {});
  const chequeOf = useCheques();
  const stateOf = (p: ShopPaymentDoc) => p.cheque_status ?? chequeOf(p)?.status;
  const rows = (all.data ?? []).filter((p) => {
    if (p.kind === "transfer") return false;
    if (checks && p.method !== "cheque") return false;
    if (p.status === "posted") return true;
    const state = stateOf(p);
    return checks && !!state && BOUNCED.includes(state);
  });
  if (checks) {
    const due = (p: ShopPaymentDoc) => p.cheque_due ?? chequeOf(p)?.due_date ?? p.date;
    const rank = (p: ShopPaymentDoc) => {
      const state = stateOf(p);
      return state && WAITING.includes(state) ? 0 : 1;
    };
    rows.sort((a, b) => rank(a) - rank(b) || due(a).localeCompare(due(b)));
  }
  return { ...all, rows, chequeOf, stateOf };
}

/** «در انتظار وصول» with its two buttons, or what became of the cheque. */
function ChequeState({ payment, cheque }: { payment: ShopPaymentDoc; cheque?: Cheque }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const writable = useWritable();
  const move = useCoreMutation("core.cheque.status");
  const [asking, setAsking] = useState(false);
  const state = payment.cheque_status ?? cheque?.status;
  if (payment.method !== "cheque" || !state) return null;
  const due = payment.cheque_due ?? cheque?.due_date;
  const run = async (steps: ChequeStatus[], done: string) => {
    if (!cheque) return;
    try {
      for (const status of steps) await move.mutateAsync({ id: cheque.id, status });
      toast.add({ title: done, type: "success" });
      setAsking(false);
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
  };
  if (!WAITING.includes(state))
    return (
      <StatusChip tone={BOUNCED.includes(state) ? "loss" : "profit"}>
        {t(BOUNCED.includes(state) ? "core.classic.money.check_bounced" : "core.classic.money.check_cleared")}
      </StatusChip>
    );
  // a received cheque goes to the bank before it can clear
  const clearing: ChequeStatus[] =
    state === "issued" ? ["paid"] : state === "on_hand" ? ["deposited", "cleared"] : ["cleared"];
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="text-caption text-muted-foreground">
        {t("core.classic.money.check_pending")}
        {due ? ` · ${t("core.classic.money.check_due_line", { date: fmt.date(due) })}` : ""}
      </span>
      {writable && cheque ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={move.isPending}
            onClick={() => void run(clearing, t("core.classic.money.cleared_toast"))}
          >
            {t("core.classic.money.clear")}
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setAsking(true)}>
            {t("core.classic.money.bounce")}
          </Button>
          <FormDialog
            open={asking}
            onOpenChange={setAsking}
            title={payment.number}
            description={t("core.classic.money.bounce_ask")}
            submitLabel={t("core.classic.money.bounce")}
            pending={move.isPending}
            onSubmit={() => void run(["bounced"], t("core.classic.money.bounced_toast"))}
            testId="ask-bounce"
          >
            {null}
          </FormDialog>
        </>
      ) : null}
    </span>
  );
}

/** What customers said they paid from their own link; nothing counts until the owner confirms it. */
function Claim({ claim }: { claim: PortalClaim }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.money.accounts", {}).data ?? [];
  const approve = useCoreMutation("core.portal.claim_approve");
  const reject = useCoreMutation("core.portal.claim_reject");
  const [picked, setPicked] = useState("");
  const [asking, setAsking] = useState(false);
  const fitting = accounts.filter((a) => a.active !== false && a.balance.unit === claim.amount.unit);
  const account = picked || (fitting.length === 1 ? fitting[0]?.id : "") || "";
  const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <div className="flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0">
      <p>
        <strong>{claim.party_name}</strong> · {money.full(claim.amount)}
      </p>
      <p className="text-small text-muted-foreground">
        {[
          t(`core.classic.money.${claim.method}`),
          claim.reference,
          fmt.date(claim.date),
          claim.cheque_due_date ? t("core.classic.money.claim_due", { date: fmt.date(claim.cheque_due_date) }) : "",
          claim.note,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {claim.invoice_id ? (
        <Link to={`/sales/${claim.invoice_id}`} className="text-small text-primary underline">
          {t("core.classic.money.claim_invoice", { number: claim.invoice_no ?? "" })}
        </Link>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <NativeSelect
          aria-label={t("core.classic.money.claim_bank_label")}
          value={account}
          onChange={(e) => setPicked(e.target.value)}
        >
          {fitting.length === 1 ? null : <option value="">{t("core.classic.money.claim_bank")}</option>}
          {fitting.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </NativeSelect>
        <Button
          disabled={!account || approve.isPending}
          onClick={() =>
            approve.mutate(
              { id: claim.id, account_id: account },
              {
                onSuccess: () => toast.add({ title: t("core.classic.money.claim_approved"), type: "success" }),
                onError: failed,
              },
            )
          }
        >
          {t("core.classic.money.claim_approve")}
        </Button>
        <Button variant="outline" onClick={() => setAsking(true)}>
          {t("core.classic.money.claim_reject")}
        </Button>
      </div>
      <FormDialog
        open={asking}
        onOpenChange={setAsking}
        title={claim.party_name}
        description={t("core.classic.money.claim_reject_ask")}
        submitLabel={t("core.classic.money.claim_reject")}
        pending={reject.isPending}
        onSubmit={() =>
          reject.mutate(
            { id: claim.id },
            {
              onSuccess: () => {
                setAsking(false);
                toast.add({ title: t("core.classic.money.claim_rejected"), type: "success" });
              },
              onError: failed,
            },
          )
        }
        testId="ask-reject"
      >
        {null}
      </FormDialog>
    </div>
  );
}

function Claims() {
  const t = useT();
  const owner = useSeesCost();
  const claims = useCoreQuery("core.portal.claim_list", { status: "pending" }, owner).data?.items ?? [];
  if (!claims.length) return null;
  return (
    <Panel title={t("core.classic.money.claims", { count: claims.length })}>
      <p className="text-small text-muted-foreground">{t("core.classic.money.claims_hint")}</p>
      {claims.map((c) => (
        <Claim key={c.id} claim={c} />
      ))}
    </Panel>
  );
}

/** The sign and colour of money in or out. */
function Amount({ payment }: { payment: ShopPaymentDoc }) {
  const fmt = useFormat();
  const out = payment.kind === "payment";
  // the sign is isolated with the digits only, or RTL text pulls it to the far side of the currency
  return (
    <span className={out ? "text-credit" : "text-debit"}>
      <bdi dir="ltr">{`${out ? "-" : "+"}${fmt.amount(payment.amount)}`}</bdi> {fmt.currency(payment.amount.unit)}
    </span>
  );
}

function usePaymentDelete() {
  const t = useT();
  const remove = useCoreMutation("core.payment.void");
  return (id: string) => remove.mutateAsync({ id, date: workingDate(), reason: t("core.classic.money.void_reason") });
}

export function ClassicPayments() {
  const t = useT();
  const search = useSearch({ strict: false }) as Record<string, string | number | undefined>;
  // old links that opened the full screen's dialog land on the create page instead
  if (search.new) {
    const { new: type, ...rest } = search;
    return <Navigate to="/money/new" search={{ ...rest, type } as never} replace />;
  }
  return <PaymentList title={t("core.classic.money.title")} />;
}

function PaymentList({ title }: { title: string }) {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const writable = useWritable();
  const remove = usePaymentDelete();
  const [checks, setChecks] = useState(false);
  const [page, setPage] = useState(1);
  const list = usePayments(checks);
  const columns: Column<ShopPaymentDoc>[] = [
    { key: "number", label: t("core.classic.number"), cell: (p) => <bdi dir="ltr">{p.number}</bdi> },
    {
      key: "kind",
      label: t("core.classic.kind"),
      cell: (p) => (
        <StatusChip tone={p.kind === "receipt" ? "info" : "warning"}>
          {t(`core.classic.money.${p.kind === "receipt" ? "receipt" : "payment"}`)}
        </StatusChip>
      ),
    },
    {
      key: "invoice",
      label: t("core.classic.invoice"),
      cell: (p) =>
        p.invoice_id && p.invoice_number ? (
          <Link to={invoicePath(p)} className="text-primary underline">
            <bdi dir="ltr">{p.invoice_number}</bdi>
          </Link>
        ) : (
          "-"
        ),
    },
    { key: "bank", label: t("core.classic.bank"), cell: (p) => p.account_name },
    { key: "amount", label: t("core.classic.amount"), cell: (p) => <Amount payment={p} />, end: true },
    {
      key: "method",
      label: t("core.classic.method"),
      cell: (p) => (
        <span className="flex flex-wrap items-center gap-1">
          {t(`core.classic.money.${p.method}`)}
          {p.reference ? (
            <span>
              · <bdi>{p.reference}</bdi>
            </span>
          ) : null}
          <ChequeState payment={p} cheque={list.chequeOf(p)} />
        </span>
      ),
    },
    { key: "date", label: t("core.classic.date"), cell: (p) => fmt.date(p.date) },
  ];
  const add = writable ? (
    <LinkButton to="/money/new" primary testId="payment-new">
      {t("core.classic.money.new")}
    </LinkButton>
  ) : undefined;
  const tab = (on: boolean) => () => {
    setChecks(on);
    setPage(1);
  };
  return (
    <Screen
      title={title}
      description={<CompanyLine />}
      actions={
        writable ? (
          <LinkButton to="/money/new" primary testId="payment-add">
            {`+ ${t("core.classic.money.new")}`}
          </LinkButton>
        ) : undefined
      }
      testId="classic-payments"
    >
      <Claims />
      <div className="flex gap-2">
        <Button variant={checks ? "outline" : "default"} aria-pressed={!checks} onClick={tab(false)}>
          {t("core.classic.money.tab_all")}
        </Button>
        <Button variant={checks ? "default" : "outline"} aria-pressed={checks} onClick={tab(true)}>
          {t("core.classic.money.tab_checks")}
        </Button>
      </div>
      <QueryState pending={list.isPending} error={list.error ? errorText(list.error) : null}>
        <ListTable
          rows={list.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
          columns={columns}
          rowKey={(p) => p.id}
          page={page}
          total={list.rows.length}
          onPage={setPage}
          testId="payment-rows"
          empty={{ title: t("core.classic.money.empty"), hint: t("core.classic.money.empty_hint"), action: add }}
          actions={(p) =>
            p.status !== "posted" ? null : (
              <>
                <RowAction to={`/money/${p.id}`} name={p.number}>
                  {t("core.classic.view")}
                </RowAction>
                {writable ? (
                  <>
                    <RowAction to={`/money/${p.id}/edit`} name={p.number}>
                      {t("core.classic.edit")}
                    </RowAction>
                    <DeleteAction name={p.number} run={() => remove(p.id)} done={t("core.classic.money.deleted")} />
                  </>
                ) : null}
              </>
            )
          }
        />
      </QueryState>
    </Screen>
  );
}

export function ClassicPayment() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const navigate = useNavigate();
  const writable = useWritable();
  const remove = usePaymentDelete();
  const { id } = useParams({ strict: false }) as { id?: string };
  const all = useAllRows("core.money.page", {});
  const chequeOf = useCheques();
  const account = useCoreQuery("core.money.accounts", { all: true });
  const p = useKept(
    id,
    all.data?.find((x) => x.id === id),
  );
  if (!p) return <Missing query={all} back="/money" />;
  const box = account.data?.find((a) => a.id === p.account_id);
  return (
    <Screen
      title={t("core.classic.money.view_title")}
      description={t("core.classic.money.number_line", { number: p.number })}
      actions={
        <>
          {writable && p.status === "posted" ? (
            <>
              <LinkButton to={`/money/${p.id}/edit`} primary>
                {t("core.classic.edit")}
              </LinkButton>
              <DeleteAction
                name={p.number}
                outlined
                run={async () => {
                  await remove(p.id);
                  void navigate({ to: "/money" });
                }}
                done={t("core.classic.money.deleted")}
              />
            </>
          ) : null}
          <LinkButton to="/money">{t("core.classic.back")}</LinkButton>
        </>
      }
      testId="classic-payment"
    >
      <Panel title={p.number}>
        <Facts
          items={[
            {
              label: t("core.classic.kind"),
              value: t(`core.classic.money.${p.kind === "receipt" ? "receipt" : "payment"}`),
            },
            { label: t("core.classic.amount"), value: <Amount payment={p} /> },
            { label: t("core.classic.date"), value: fmt.date(p.date) },
            {
              label: t("core.classic.method"),
              value: (
                <span className="flex flex-wrap items-center gap-1">
                  {t(`core.classic.money.${p.method}`)}
                  <ChequeState payment={p} cheque={chequeOf(p)} />
                </span>
              ),
            },
            ...(p.invoice_id && p.invoice_number
              ? [
                  {
                    label: t("core.classic.invoice"),
                    value: (
                      <>
                        <Link to={invoicePath(p)} className="text-primary underline">
                          <bdi dir="ltr">{p.invoice_number}</bdi>
                        </Link>
                        <span className="block text-small text-muted-foreground">
                          {t("core.classic.money.customer_line", { name: p.party_name || "—" })}
                        </span>
                      </>
                    ),
                  },
                ]
              : []),
            {
              label: t("core.classic.bank"),
              value: (
                <>
                  {p.account_name}
                  {box ? (
                    <span className="block text-small text-muted-foreground">
                      {t("core.classic.money.balance_line", { amount: money.full(box.balance) })}
                    </span>
                  ) : null}
                </>
              ),
            },
            ...(p.reference
              ? [{ label: t("core.classic.money.reference"), value: <bdi dir="ltr">{p.reference}</bdi> }]
              : []),
            ...(p.memo ? [{ label: t("core.classic.note"), value: p.memo }] : []),
          ]}
        />
      </Panel>
    </Screen>
  );
}
