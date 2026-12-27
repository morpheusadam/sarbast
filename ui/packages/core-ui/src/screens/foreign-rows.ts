/** The units a statement can run in: the base unit first, then every other unit the party holds. */
export function statementUnits(base: string, balances: readonly { unit: string }[] | undefined): string[] {
  const rest = [...new Set((balances ?? []).map((m) => m.unit))].filter((u) => u !== base).sort();
  return [base, ...rest];
}

/** One party's non-base balances out of the `core.party.foreign_balances` list (empty when it has none). */
export function foreignRows<M extends { unit: string; minor: string }>(
  list: readonly { party_id: string; balance: M[] }[] | undefined,
  partyId: string,
): M[] {
  return (list ?? []).find((r) => r.party_id === partyId)?.balance.filter((m) => BigInt(m.minor) !== 0n) ?? [];
}
