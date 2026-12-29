import { decAdd, decSub, type Invoice, type IntStr, intStr } from "@sarbast/client-core";

/**
 * What the party owed besides this invoice and what they owe with it (positive = they owe the
 * shop). `now` is the party's balance today, which already holds a posted invoice.
 */
export function invoiceBalances(
  d: Pick<Invoice, "kind" | "status" | "total" | "paid">,
  now: IntStr,
): { previous: IntStr; next: IntStr } {
  const open = intStr(decSub(d.total.minor, d.paid.minor));
  // a purchase and a returned sale leave the shop owing
  const owes = d.kind === "sale" || d.kind === "purchase_return";
  const effect = owes ? open : intStr(decSub("0", open));
  if (d.status === "posted") return { previous: intStr(decSub(now, effect)), next: now };
  if (d.status === "draft") return { previous: now, next: intStr(decAdd(now, effect)) };
  return { previous: now, next: now };
}
