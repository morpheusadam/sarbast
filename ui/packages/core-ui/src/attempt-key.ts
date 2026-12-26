/** The last request a form sent and the idempotency key it went with. */
export interface Attempt {
  body: string;
  key: string | undefined;
}

/**
 * Idempotency key for one request. The same request sent again (a retry after a timeout, a
 * double click) reuses its key, so the server answers it once; a request with different input gets
 * a fresh key, so an edited form is never taken for a replay. The caller clears the slot after a
 * confirmed save.
 */
export function attemptKey(
  slot: { current: Attempt | null },
  input: unknown,
  newKey: () => string | undefined,
): string | undefined {
  const body = JSON.stringify(input) ?? "";
  if (slot.current?.body !== body) slot.current = { body, key: newKey() };
  return slot.current.key;
}
