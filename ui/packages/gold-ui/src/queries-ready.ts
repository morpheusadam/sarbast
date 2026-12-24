/**
 * F57: a primary action clicked right after the page opens must not be swallowed. The action stays
 * disabled (and its handler returns early) until every query that feeds the form defaults has answered,
 * success or error, so a click can never race with the default cash box or currency still loading.
 */
export const queriesReady = (...queries: readonly { readonly isPending: boolean }[]): boolean =>
  queries.every((q) => !q.isPending);
