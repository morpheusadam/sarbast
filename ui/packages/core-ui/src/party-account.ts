import type { Account, PartyKind } from "@sarbast/client-core";

/** Where a person's line lands: a sale owes us (receivable), a purchase we owe (payable), an expense is a cost. */
export type PartyContext = "sale" | "purchase" | "expense";

const KEY: Record<PartyContext, string> = { sale: "ar", purchase: "ap", expense: "general_expense" };

/** Context a person implies when the screen gives none (customer = sale, supplier = purchase). */
export function contextOfKind(kind: PartyKind | undefined): PartyContext {
  return kind === "supplier" ? "purchase" : "sale";
}

/** The account a line defaults to for this context (system key first), or null when the chart has none. */
export function defaultAccountFor(context: PartyContext, accounts: Account[]): string | null {
  const hit = accounts.find((a) => a.key === KEY[context] && !a.is_group && a.active !== false);
  return hit?.id ?? null;
}
