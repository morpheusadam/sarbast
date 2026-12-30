import { PortalWaiting } from "./portal-waiting";
import { type ExchangePosition, type MoneyAccount, type PaymentDoc, type ShopPaymentDoc } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, cn, type DataColumn, DataTable, QueryState, StatusChip } from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Building2,
  Landmark,
  Pencil,
  HandCoins,
  Plus,
  Printer,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { useShop } from "../shop";
import { OwnerMoneyDialog } from "./shop-money-entries";
import { ShopMoneyList } from "./money-list";
import { docStatusTone, workingDate, useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { ReceiptSheet } from "./print";
import { ReasonDialog, Screen } from "../ui";
import { BanksDialog, CashAccountDialog, RevalueDialog, TransferDialog } from "./money-forms";
import { METHODS, type Prefill, SettlePanel } from "./settle";
import { VoiceLauncher } from "../voice/voice-entry";
import { useSeesCost } from "./staff";

export const MoneyScreen = () => <MoneyPage />;
/** Only the banks and cash boxes: what each holds, a new one, moving money between them. */
export const BanksScreen = () => <MoneyPage banksOnly />;

/** Cash and bank: balances, every receipt/payment/transfer, and new money in or out. */
function MoneyPage({ banksOnly = false }: { banksOnly?: boolean }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as Partial<
    Record<
      "new" | "party" | "invoice" | "amount" | "slip_amount" | "slip_date" | "slip_ref" | "from" | "to" | "kind",
      string
    >
  >;
  const accounts = useCoreQuery("core.money.accounts", { all: true });
  const [editing, setEditing] = useState<{ account: MoneyAccount | null } | null>(null);
  const [transfer, setTransfer] = useState(false);
  const [revaluing, setRevaluing] = useState<ExchangePosition["positions"][number] | null>(null);
  const [banks, setBanks] = useState(false);
  const [owner, setOwner] = useState(false);
  const [printing, setPrinting] = useState<PaymentDoc | null>(null);
  const [voiding, setVoiding] = useState<PaymentDoc | null>(null);
  const shop = useShop();
  const voidPayment = useCoreMutation("core.payment.void");
  const voidTransfer = useCoreMutation("core.transfer.void");
  const voidError = voidPayment.error ?? voidTransfer.error;
  const [correcting, setCorrecting] = useState<ShopPaymentDoc | null>(null);
  const voided: ShopPaymentDoc | null = voiding;
  const list = useCoreQuery("core.money.list", {}, !shop);
  // a seller takes money in; paying, moving and correcting it is for whoever keeps the books
  const full = useSeesCost();
  const exchange = useCoreQuery("core.exchange.position", {}, full);
  const [picked, setDialog] = useState<Prefill | null>(null);
  const fromSearch: Prefill | null =
    search.new === "receipt" || (full && search.new === "payment")
      ? {
          kind: search.new,
          party: search.party,
          invoice: search.invoice,
          amount: search.amount,
          slip: search.slip_amount
            ? { amount: search.slip_amount, date: search.slip_date ?? "", reference: search.slip_ref ?? "" }
            : undefined,
        }
      : null;
  const dialog = picked ?? fromSearch;
  // The account card in use narrows the movements below; "" shows every account.
  const [account, setAccount] = useState("");
  const rows = (list.data ?? []).filter((r) => !account || r.account_id === account);

  /** Open the form again with what was saved; nothing changes until it is saved. */
  const correct = (r: ShopPaymentDoc) => {
    if (r.kind === "transfer") return setCorrecting(r);
    setDialog({ kind: r.kind, party: r.party_id ?? undefined, replaces: r });
  };

  const close = () => {
    setDialog(null);
    if (search.new) navigate({ to: "/money", search: {}, replace: true });
  };

  const columns: DataColumn<PaymentDoc>[] = [
    {
      id: "number",
      header: t("core.invoice.number"),
      cell: (r) => (
        <bdi dir="ltr" className="font-medium">
          {r.number}
        </bdi>
      ),
      sortValue: (r) => r.number,
    },
    { id: "date", header: t("core.invoice.date"), cell: (r) => fmt.date(r.date), sortValue: (r) => r.date },
    {
      id: "kind",
      header: t("core.money.kind"),
      cell: (r) => (
        <StatusChip tone={r.kind === "receipt" ? "profit" : r.kind === "payment" ? "loss" : "info"}>
          {t(`core.doc_type.${r.kind}`)}
        </StatusChip>
      ),
      sortValue: (r) => r.kind,
    },
    {
      id: "party",
      header: t("core.money.party"),
      cell: (r) => r.party_name || t("core.common.none"),
      sortValue: (r) => r.party_name,
    },
    {
      id: "account",
      header: t("core.money.account"),
      cell: (r) => r.account_name,
      sortValue: (r) => r.account_name,
      hideable: true,
    },
    {
      id: "method",
      header: t("core.money.method"),
      cell: (r) => t(`core.method.${r.method}`),
      sortValue: (r) => r.method,
      hideable: true,
    },
    {
      id: "reference",
      header: t("core.money.reference"),
      cell: (r) => <bdi dir="auto">{r.reference}</bdi>,
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "amount",
      header: t("core.money.amount"),
      align: "end",
      cell: (r) => (
        <>
          <Amount
            value={money.amount(r.amount)}
            tone={r.kind === "receipt" ? "profit" : r.kind === "payment" ? "loss" : "neutral"}
            className="font-medium"
          />
          {r.base_minor && r.rate ? (
            <span className="block text-caption text-muted-foreground" data-testid="money-fx">
              {t("core.fx.equals", {
                amount: money.full({ unit: baseUnit(), minor: r.base_minor } as typeof r.amount),
              })}{" "}
              @ {r.rate}
              {r.rate_source ? ` (${t(`core.fx.source_${r.rate_source}` as never)})` : ""}
            </span>
          ) : null}
          {r.received ? (
            <span className="block text-caption text-muted-foreground" data-testid="money-received">
              {money.full(r.amount)} ← {money.full(r.received)}
            </span>
          ) : null}
        </>
      ),
      sortValue: (r) => money.key(r.amount),
    },
    {
      id: "status",
      header: t("core.invoice.status"),
      cell: (r) => <StatusChip tone={docStatusTone[r.status]}>{t(`core.status.${r.status}`)}</StatusChip>,
      hideable: true,
    },
    {
      id: "print",
      header: t("core.invoice.print"),
      align: "end",
      cell: (r) => (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`${t("core.invoice.print")}: ${r.number}`}
          onClick={() => setPrinting(r)}
          data-testid="money-print"
        >
          <Printer aria-hidden />
        </Button>
      ),
    },
    {
      id: "void",
      header: t("core.invoice.void"),
      align: "end",
      cell: (r) =>
        r.status === "posted" ? (
          <Button variant="ghost" size="sm" onClick={() => setVoiding(r)} data-testid="money-void">
            {t("core.invoice.void")}
          </Button>
        ) : null,
    },
  ];

  return (
    <Screen
      title={t(banksOnly ? "core.shopmenu.banks" : "core.money.title")}
      description={banksOnly ? undefined : t("core.money.description")}
      actions={
        <>
          {banksOnly ? null : (
            <Button onClick={() => setDialog({ kind: "receipt" })} data-testid="money-receive">
              <ArrowDownLeft aria-hidden />
              {t("core.action.receive")}
            </Button>
          )}
          {full && !banksOnly ? (
            <Button variant="outline" onClick={() => setDialog({ kind: "payment" })} data-testid="money-pay">
              <ArrowUpRight aria-hidden />
              {t("core.action.pay")}
            </Button>
          ) : null}
          {banksOnly ? null : (
            <VoiceLauncher
              kinds={full ? ["receipt", "payment"] : ["receipt"]}
              testId="money-voice"
              onApply={(v) => {
                if (v.kind !== "receipt" && !(full && v.kind === "payment")) return;
                setDialog({
                  kind: v.kind,
                  party: v.partyId || undefined,
                  voice: {
                    date: v.date,
                    unit: v.unit,
                    amountMinor: v.amountMinor,
                    rate: v.rate,
                    description: v.description,
                  },
                });
              }}
            />
          )}
          {full ? (
            <>
              <Button
                variant="outline"
                disabled={!accounts.data}
                onClick={() => setTransfer(true)}
                data-testid="money-transfer"
              >
                <ArrowLeftRight aria-hidden />
                {t("core.money.transfer")}
              </Button>
              {shop && !banksOnly ? (
                <Button variant="outline" onClick={() => setOwner(true)} data-testid="money-owner">
                  <HandCoins aria-hidden />
                  {t("core.shop.owner.button")}
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => setEditing({ account: null })} data-testid="money-account-add">
                <Plus aria-hidden />
                {t("core.money.account_new")}
              </Button>
              <Button variant="ghost" onClick={() => setBanks(true)} data-testid="money-banks">
                <Landmark aria-hidden />
                {t(shop ? "core.money.banks" : "gold.pmoney.bank.title")}
              </Button>
            </>
          ) : null}
        </>
      }
    >
      {banksOnly ? null : <PortalWaiting />}
      {owner ? <OwnerMoneyDialog accounts={accounts.data ?? []} onClose={() => setOwner(false)} /> : null}
      <QueryState
        pending={accounts.isPending}
        error={accounts.error ? errorText(accounts.error) : null}
        onRetry={() => accounts.refetch()}
        rows={2}
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="money-accounts">
          {(accounts.data ?? []).map((a) => {
            const Icon = a.kind === "cash" ? Wallet : Building2;
            return (
              <div key={a.id} className="relative">
                <button
                  type="button"
                  aria-pressed={banksOnly ? undefined : account === a.id}
                  onClick={() => {
                    if (!banksOnly) setAccount(account === a.id ? "" : a.id);
                    else if (full) setEditing({ account: a });
                  }}
                  className={cn(
                    "flex size-full min-h-touch flex-col gap-2 rounded-xl border bg-card p-4 text-start transition-colors hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none",
                    account === a.id && "border-primary bg-primary/5",
                    a.active === false && "opacity-60",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-small text-muted-foreground">{a.name}</span>
                    <Icon aria-hidden className="size-4 text-muted-foreground" />
                  </span>
                  {full ? (
                    <Amount
                      value={money.amount(a.balance)}
                      unit={fmt.currency(a.balance.unit)}
                      className="text-h3 font-bold"
                    />
                  ) : null}
                  {a.account_no || a.branch ? (
                    <span className="text-caption text-muted-foreground">
                      {a.branch ? <span>{a.branch}</span> : null}
                      {a.account_no && a.branch ? " · " : null}
                      {a.account_no ? <bdi dir="ltr">{a.account_no}</bdi> : null}
                    </span>
                  ) : null}
                </button>
                {full ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute end-1 bottom-1"
                    aria-label={`${t("core.money.account_edit")}: ${a.name}`}
                    onClick={() => setEditing({ account: a })}
                  >
                    <Pencil aria-hidden />
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      </QueryState>
      {exchange.data?.positions.length ? (
        <section className="rounded-xl border bg-card p-4" data-testid="money-position">
          <h2 className="mb-2 text-small font-semibold">{t("core.money.position")}</h2>
          <ul className="flex flex-col gap-1 text-small">
            {exchange.data.positions.map((p) => (
              <li key={p.unit} className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">{money.full(p.held)}</span>
                <span className="text-muted-foreground">
                  {t("core.money.position_cost", { cost: money.full(p.cost), rate: money.full(p.rate) })}
                </span>
                <Button size="sm" variant="outline" onClick={() => setRevaluing(p)} data-testid={`revalue-${p.unit}`}>
                  {t("core.money.revalue")}
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-small text-muted-foreground">
            {t("core.money.fx_realised")}: {money.full(exchange.data.realised)}
          </p>
        </section>
      ) : null}
      {banksOnly ? null : shop ? (
        <ShopMoneyList
          key={`${search.from}|${search.to}|${search.kind}`}
          asked={search}
          account={account}
          onPrint={setPrinting}
          onVoid={setVoiding}
          onCorrect={correct}
        />
      ) : (
        <QueryState
          pending={list.isPending}
          error={list.error ? errorText(list.error) : null}
          onRetry={() => list.refetch()}
          rows={8}
        >
          <DataTable
            viewKey="money"
            testId="money-table"
            caption={t("core.money.title")}
            columns={columns}
            rows={rows}
            rowId={(r) => r.id}
            searchText={(r) => `${r.number} ${r.party_name} ${r.reference}`}
            filters={[
              {
                id: "kind",
                label: t("core.money.kind"),
                value: (r) => r.kind,
                options: (["receipt", "payment", "transfer"] as const).map((k) => ({
                  value: k,
                  label: t(`core.doc_type.${k}`),
                })),
              },
              {
                id: "method",
                label: t("core.money.method"),
                value: (r) => r.method,
                options: METHODS.map((m) => ({ value: m, label: t(`core.method.${m}`) })),
              },
            ]}
            initialSort={{ id: "date", desc: true }}
            emptyText={t("core.money.empty")}
          />
        </QueryState>
      )}
      {voiding ? (
        <ReasonDialog
          title={t("core.document.void_title", { number: voiding.number })}
          description={
            voided?.batch_amount && voided.batch_amount.minor !== voided.amount.minor
              ? t("core.money.void_batch_body", { amount: money.full(voided.batch_amount) })
              : t("core.document.cancel_body")
          }
          submitLabel={t("core.invoice.void")}
          pending={voidPayment.isPending || voidTransfer.isPending}
          error={voidError ? errorText(voidError) : null}
          onClose={() => setVoiding(null)}
          onSubmit={(reason) =>
            (voiding.kind === "transfer" ? voidTransfer : voidPayment).mutate(
              { id: voiding.id, date: workingDate(), reason },
              { onSuccess: () => setVoiding(null) },
            )
          }
          testId="money-void-dialog"
        />
      ) : null}
      {printing ? <ReceiptSheet doc={printing} onClose={() => setPrinting(null)} /> : null}
      {banks ? <BanksDialog onClose={() => setBanks(false)} /> : null}
      {editing ? <CashAccountDialog account={editing.account} onClose={() => setEditing(null)} /> : null}
      {revaluing ? <RevalueDialog position={revaluing} onClose={() => setRevaluing(null)} /> : null}
      {transfer ? (
        <TransferDialog
          accounts={(accounts.data ?? []).filter((a) => a.active !== false)}
          onClose={() => setTransfer(false)}
        />
      ) : null}
      {correcting ? (
        <TransferDialog
          accounts={(accounts.data ?? []).filter((a) => a.active !== false)}
          replaces={correcting}
          onClose={() => setCorrecting(null)}
        />
      ) : null}
      {dialog ? (
        <SettlePanel
          key={`${dialog.kind}-${dialog.invoice ?? ""}-${dialog.replaces?.id ?? ""}`}
          prefill={dialog}
          onClose={close}
        />
      ) : null}
    </Screen>
  );
}
