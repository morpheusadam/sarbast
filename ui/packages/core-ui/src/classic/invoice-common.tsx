import {
  decSub,
  intStr,
  type Invoice,
  type InvoiceSummary,
  type Money,
  type MoneyAccount,
  type Party,
} from "@sarbast/client-core";
import { type MessageKey, useT } from "@sarbast/i18n";
import { StatusChip, type Tone } from "@sarbast/ui-kit";
import { useCoreQuery } from "../lib";
import { owedAmounts } from "../papers/balance";
import { WALK_IN } from "../screens/shop-invoice";

/** What the invoice pages share: the one word for the state of an invoice, and what is left of it. */

export type Kind = "sale" | "purchase";
export type InvoiceState = "draft" | "sent" | "partial" | "paid" | "overdue" | "cancelled";

const TONE: Record<InvoiceState, Tone> = {
  draft: "draft",
  sent: "info",
  partial: "warning",
  paid: "profit",
  overdue: "loss",
  cancelled: "neutral",
};

export const stateKey = (state: InvoiceState): MessageKey => `core.classic.invoice.state.${state}`;

export function stateOf(inv: Pick<InvoiceSummary, "status" | "pay_status" | "due_date">, today: string): InvoiceState {
  if (inv.status === "draft") return "draft";
  if (inv.status === "void") return "cancelled";
  if (inv.pay_status !== "unpaid") return inv.pay_status;
  return inv.due_date < today ? "overdue" : "sent";
}

export function StateChip({ state }: { state: InvoiceState }) {
  const t = useT();
  return <StatusChip tone={TONE[state]}>{t(stateKey(state))}</StatusChip>;
}

/** Total, paid and what is left, in the currency the invoice is owed in. */
export function balanceOf(inv: Pick<Invoice, "owed_unit" | "total" | "paid" | "doc_total" | "paid_doc">) {
  const { total, paid } = owedAmounts(inv);
  const left: Money = { unit: total.unit, minor: intStr(decSub(total.minor, paid.minor)) };
  return { total, paid, left };
}

export const isOpen = (state: InvoiceState) => state === "sent" || state === "partial" || state === "overdue";
export const baseOf = (kind: string) => (kind.startsWith("sale") ? "/sales" : "/purchases");

/** Everyone who can be named on an invoice: the nameless buyer of the books is not one of them. */
export function useNamedParties(): { list: Party[]; walkIn?: string; pending: boolean } {
  const q = useCoreQuery("core.party.list", { kind: "all" });
  return {
    list: (q.data ?? []).filter((p) => p.code !== WALK_IN),
    walkIn: q.data?.find((p) => p.code === WALK_IN)?.id,
    pending: q.isPending,
  };
}

export function usePayAccounts(): { list: MoneyAccount[]; pending: boolean } {
  const q = useCoreQuery("core.money.accounts", {});
  return { list: (q.data ?? []).filter((a) => !a.hide_in_vouchers), pending: q.isPending };
}
