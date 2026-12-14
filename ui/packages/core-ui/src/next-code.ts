import type { Account, AccountType } from "@sarbast/client-core";

/**
 * The next free code under a parent (or among the top accounts of a type): the highest all-digit
 * code among the siblings plus one, keeping its width. Empty when there is nothing to count from.
 */
export function nextAccountCode(accounts: readonly Account[], type: AccountType, parentId: string): string {
  const siblings = accounts.filter((a) => (parentId ? a.parent_id === parentId : a.type === type && !a.parent_id));
  const codes = siblings.map((a) => a.code).filter((c) => /^\d+$/.test(c));
  if (codes.length === 0) return "";
  const top = codes.reduce((m, c) => (BigInt(c) > BigInt(m) ? c : m));
  const next = String(BigInt(top) + 1n);
  return next.padStart(top.length, "0");
}
