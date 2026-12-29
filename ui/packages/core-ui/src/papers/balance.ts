import { decAdd, decSub, type Invoice, type IntStr, intStr, type Money } from "@sarbast/client-core";

/** The total and the paid part in the money the debt is owed in. */
export function owedAmounts(d: Pick<Invoice, "owed_unit" | "total" | "paid" | "doc_total" | "paid_doc">): {
  total: Money;
  paid: Money;
} {
  return d.owed_unit && d.doc_total && d.paid_doc
    ? { total: d.doc_total, paid: d.paid_doc }
    : { total: d.total, paid: d.paid };
}

/**
 * What the party owed before this invoice and what they owe with it (positive = they owe the
 * shop), in the money of the debt. `null` when there is nothing to tell (a void document).
 */
export function invoiceBalances(
  d: Pick<Invoice, "kind" | "owed_unit" | "total" | "paid" | "doc_total" | "paid_doc" | "buyer">,
): { previous: IntStr; next: IntStr } | null {
  const previous = d.buyer?.previous?.minor;
  if (previous === undefined) return null;
  const { total, paid } = owedAmounts(d);
  const open = intStr(decSub(total.minor, paid.minor));
  // a purchase and a returned sale leave the shop owing
  const owes = d.kind === "sale" || d.kind === "purchase_return";
  return { previous, next: intStr(owes ? decAdd(previous, open) : decSub(previous, open)) };
}
