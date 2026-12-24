/** One party's non-base balances out of the `core.party.foreign_balances` list (empty when it has none). */
export function foreignRows<M extends { unit: string; minor: string }>(
  list: readonly { party_id: string; balance: M[] }[] | undefined,
  partyId: string,
): M[] {
  return (list ?? []).find((r) => r.party_id === partyId)?.balance.filter((m) => BigInt(m.minor) !== 0n) ?? [];
}
